import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, mkdtemp, open, rename, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { FastifyReply } from "fastify";
import { MediaStatus, MediaType, Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db/prisma.js";
import { requirePermission } from "../middleware/require-permission.js";
import { audit } from "../services/auth.service.js";
import { eventBus, EventTypes } from "../events/event-bus.js";
import { getSettings } from "../services/settings.service.js";

const uuid = z.string().uuid();
const actor = (request: { user?: unknown }) => (request.user as { sub: string }).sub;
const storageRoot = resolve(process.env.MUTHO_MEDIA_STORAGE_PATH ?? fileURLToPath(new URL("../../uploads", import.meta.url)));
const mediaInclude = { uploadedBy: { select: { id: true, username: true } }, approvedBy: { select: { id: true, username: true } }, translations: true, _count: { select: { authorAvatars: true, articles: { where: { article: { status: "PUBLISHED" } } } } } } satisfies Prisma.MediaInclude;
const mediaQuery = z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(24), q: z.string().trim().max(160).optional(), status: z.nativeEnum(MediaStatus).optional(), mediaType: z.nativeEnum(MediaType).optional() });
const metadataInput = z.object({ alt_en: z.string().max(500).nullable().optional(), alt_bn: z.string().max(500).nullable().optional(), caption_en: z.string().max(20000).nullable().optional(), caption_bn: z.string().max(20000).nullable().optional(), width: z.number().int().positive().max(100000).nullable().optional(), height: z.number().int().positive().max(100000).nullable().optional(), focusX: z.number().min(0).max(1).nullable().optional(), focusY: z.number().min(0).max(1).nullable().optional(), credit: z.string().max(300).nullable().optional(), copyright: z.string().max(500).nullable().optional(), source: z.string().max(1000).nullable().optional(), license: z.string().max(300).nullable().optional() }).strict().refine((body) => Object.keys(body).length > 0, "Provide at least one metadata field");
type Translation = { languageCode: string; altText: string | null; caption: string | null };
function localized(items: Translation[], language: "en" | "bn") { return items.find((item) => item.languageCode === language); }
function serialize(media: Prisma.MediaGetPayload<{ include: typeof mediaInclude }>) {
  const en = localized(media.translations, "en"); const bn = localized(media.translations, "bn");
  return { ...media, fileSize: media.fileSize.toString(), alt_en: en?.altText ?? null, caption_en: en?.caption ?? null, alt_bn: bn?.altText ?? null, caption_bn: bn?.caption ?? null, translations: undefined, referenceCount: media._count.authorAvatars + media._count.articles };
}
class UploadError extends Error { constructor(public statusCode: number, message: string) { super(message); } }
const signatures: Record<string, { mediaType: MediaType; extension: string; aliases: string[] }> = {
  "image/jpeg": { mediaType: MediaType.IMAGE, extension: "jpg", aliases: ["jpg", "jpeg"] },
  "image/png": { mediaType: MediaType.IMAGE, extension: "png", aliases: ["png"] },
  "image/webp": { mediaType: MediaType.IMAGE, extension: "webp", aliases: ["webp"] },
  "image/gif": { mediaType: MediaType.IMAGE, extension: "gif", aliases: ["gif"] },
  "application/pdf": { mediaType: MediaType.DOCUMENT, extension: "pdf", aliases: ["pdf"] },
  "video/mp4": { mediaType: MediaType.VIDEO, extension: "mp4", aliases: ["mp4", "m4v"] },
  "video/webm": { mediaType: MediaType.VIDEO, extension: "webm", aliases: ["webm"] },
  "audio/mpeg": { mediaType: MediaType.AUDIO, extension: "mp3", aliases: ["mp3"] },
  "audio/wav": { mediaType: MediaType.AUDIO, extension: "wav", aliases: ["wav"] },
};
function sniffMime(header: Buffer): keyof typeof signatures | null {
  if (header.length >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) return "image/jpeg";
  if (header.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (header.toString("ascii", 0, 4) === "RIFF" && header.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (["GIF87a", "GIF89a"].includes(header.toString("ascii", 0, 6))) return "image/gif";
  if (header.toString("ascii", 0, 4) === "%PDF") return "application/pdf";
  if (header.length >= 12 && header.toString("ascii", 4, 8) === "ftyp") return "video/mp4";
  if (header.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return "video/webm";
  if (header.toString("ascii", 0, 3) === "ID3" || (header.length > 1 && header[0] === 0xff && (header[1]! & 0xe0) === 0xe0)) return "audio/mpeg";
  if (header.toString("ascii", 0, 4) === "RIFF" && header.toString("ascii", 8, 12) === "WAVE") return "audio/wav";
  return null;
}
async function readImageDimensions(path: string, mimeType: string): Promise<{ width: number; height: number } | null> {
  const file = await open(path, "r");
  try {
    const bytes = Buffer.alloc(256 * 1024);
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
    const data = bytes.subarray(0, bytesRead);
    if (mimeType === "image/png" && data.length >= 24) return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
    if (mimeType === "image/gif" && data.length >= 10) return { width: data.readUInt16LE(6), height: data.readUInt16LE(8) };
    if (mimeType === "image/webp" && data.length >= 30) {
      const chunk = data.toString("ascii", 12, 16);
      if (chunk === "VP8X") return { width: 1 + data.readUIntLE(24, 3), height: 1 + data.readUIntLE(27, 3) };
      if (chunk === "VP8 " && data.length >= 30) return { width: data.readUInt16LE(26) & 0x3fff, height: data.readUInt16LE(28) & 0x3fff };
      if (chunk === "VP8L" && data.length >= 25 && data[20] === 0x2f) {
        const width = 1 + data[21]! + ((data[22]! & 0x3f) << 8);
        const height = 1 + ((data[22]! & 0xc0) >> 6) + (data[23]! << 2) + ((data[24]! & 0x0f) << 10);
        return { width, height };
      }
    }
    if (mimeType === "image/jpeg" && data.length > 4) {
      let offset = 2;
      while (offset + 4 <= data.length) {
        if (data[offset] !== 0xff) { offset += 1; continue; }
        const marker = data[offset + 1]!;
        if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue; }
        const length = data.readUInt16BE(offset + 2);
        if (length < 2 || offset + 2 + length > data.length) break;
        if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) return { height: data.readUInt16BE(offset + 5), width: data.readUInt16BE(offset + 7) };
        offset += 2 + length;
      }
    }
    return null;
  } finally { await file.close(); }
}
function declaredTypeAllowed(mimeType: string, imageTypes: string[], fileTypes: string[]) { return mimeType.startsWith("image/") ? imageTypes.includes(mimeType) : fileTypes.includes(mimeType); }

const routes: FastifyPluginAsyncZod = async (app) => {
  app.get("/media-files/*", async (request, reply) => {
    const key = String((request.params as Record<string, unknown>)["*"] ?? "");
    const media = await prisma.media.findUnique({ where: { storageKey: key }, select: { publicUrl: true, mimeType: true, status: true } });
    if (!media || (media.status !== MediaStatus.ACTIVE && media.status !== MediaStatus.ARCHIVED)) return reply.code(404).send({ message: "Media file not found" });
    const path = resolve(storageRoot, key);
    if (!path.startsWith(`${storageRoot}${sep}`)) return reply.code(400).send({ message: "Invalid media path" });
    try { await stat(path); } catch { return reply.code(404).send({ message: "Media file not found" }); }
    reply.header("content-type", media.mimeType).header("content-disposition", "inline").header("x-content-type-options", "nosniff").header("cache-control", "public, max-age=31536000, immutable");
    return reply.send(createReadStream(path));
  });
  app.get("/media", { preHandler: requirePermission("media.view"), schema: { querystring: mediaQuery } }, async (request) => {
    const { page, limit, q, status, mediaType } = request.query;
    const where: Prisma.MediaWhereInput = { ...(status ? { status } : {}), ...(mediaType ? { mediaType } : {}), ...(q ? { OR: [{ originalFilename: { contains: q, mode: "insensitive" } }, { mimeType: { contains: q, mode: "insensitive" } }] } : {}) };
    const [total, rows] = await prisma.$transaction([prisma.media.count({ where }), prisma.media.findMany({ where, include: mediaInclude, orderBy: { createdAt: "desc" }, skip: (page - 1) * limit, take: limit })]);
    return { items: rows.map(serialize), page, limit, total, pages: Math.ceil(total / limit) };
  });
  app.post("/media", { preHandler: requirePermission("media.upload") }, async (request, reply) => {
    const part = await request.file();
    if (!part) return reply.code(400).send({ message: "Upload one file using the file field" });
    const settings = await getSettings(); const maxBytes = settings.media.maximumUploadSize * 1024 * 1024;
    const tempDir = await mkdtemp(join(tmpdir(), "mutho-media-")); const tempPath = join(tempDir, "upload");
    let bytes = 0; const hash = createHash("sha256"); const first = Buffer.alloc(32); let firstLength = 0;
    try {
      await pipeline(part.file, new Transform({ transform(chunk: Buffer, _encoding, callback) { bytes += chunk.length; if (bytes > maxBytes) return callback(new UploadError(413, `File exceeds the ${settings.media.maximumUploadSize} MB upload limit`)); hash.update(chunk); if (firstLength < first.length) { const amount = Math.min(first.length - firstLength, chunk.length); chunk.copy(first, firstLength, 0, amount); firstLength += amount; } callback(null, chunk); } }), createWriteStream(tempPath, { flags: "wx" }));
      if (part.file.truncated) throw new UploadError(413, "File exceeds the upload limit");
      if (!bytes) throw new UploadError(400, "Empty files cannot be uploaded");
      const mimeType = sniffMime(first.subarray(0, firstLength));
      if (!mimeType || !signatures[mimeType]) throw new UploadError(415, "File type is not supported or could not be verified");
      if (part.mimetype !== "application/octet-stream" && part.mimetype !== mimeType) throw new UploadError(415, "Declared MIME type does not match the file content");
      const verified = signatures[mimeType];
      if (!declaredTypeAllowed(mimeType, settings.media.allowedImageTypes, settings.media.allowedFileTypes)) throw new UploadError(415, "This file type is not allowed by media settings");
      const originalFilename = basename(part.filename.replaceAll("\\", "/")).replace(/[\u0000-\u001f]/g, "").slice(0, 255) || "upload";
      const originalExtension = extname(originalFilename).slice(1).toLowerCase();
      if (!verified.aliases.includes(originalExtension)) throw new UploadError(415, "Filename extension does not match verified file content");
      const checksum = hash.digest("hex");
      const duplicate = await prisma.media.findUnique({ where: { checksum }, select: { id: true, publicUrl: true, status: true } });
      if (duplicate) return reply.code(409).send({ message: "This file has already been uploaded", duplicateMedia: duplicate });
      const now = new Date(); const year = String(now.getUTCFullYear()); const month = String(now.getUTCMonth() + 1).padStart(2, "0");
      const storedFilename = `${randomUUID()}.${verified.extension}`; const storageKey = `${year}/${month}/${storedFilename}`;
      const dimensions = verified.mediaType === MediaType.IMAGE ? await readImageDimensions(tempPath, mimeType) : null;
      const directory = resolve(storageRoot, year, month); const destination = resolve(directory, storedFilename);
      await mkdir(directory, { recursive: true }); await rename(tempPath, destination);
      const uploadedById = actor(request); const publicUrl = `/api/v1/media-files/${storageKey}`;
      try {
        const media = await prisma.$transaction(async (tx) => {
          const created = await tx.media.create({ data: { storageKey, publicUrl, originalFilename, storedFilename, mimeType, extension: verified.extension, fileSize: BigInt(bytes), checksum, mediaType: verified.mediaType, width: dimensions?.width, height: dimensions?.height, uploadedById, status: MediaStatus.PENDING, translations: { create: [{ languageCode: "en" }, { languageCode: "bn" }] } }, include: mediaInclude });
          await audit("media.uploaded", uploadedById, "media", created.id, { checksum, fileSize: bytes, mimeType }, tx);
          await eventBus.publish(EventTypes.MediaUploaded, { mediaId: created.id, userId: uploadedById, uploaderId: uploadedById, mediaType: created.mediaType }, uploadedById, tx);
          return created;
        });
        return reply.code(201).send(serialize(media));
      } catch (error) { await rm(destination, { force: true }); if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return reply.code(409).send({ message: "This file has already been uploaded" }); throw error; }
    } catch (error) {
      if (error instanceof UploadError) return reply.code(error.statusCode).send({ message: error.message });
      if ((error as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE") return reply.code(413).send({ message: "File exceeds the upload limit" });
      throw error;
    } finally { await rm(tempDir, { recursive: true, force: true }); }
  });
  app.get("/media/:id", { preHandler: requirePermission("media.view"), schema: { params: z.object({ id: uuid }) } }, async (request, reply) => {
    const media = await prisma.media.findUnique({ where: { id: request.params.id }, include: mediaInclude });
    if (!media) return reply.code(404).send({ message: "Media item not found" });
    return serialize(media);
  });
  app.get("/media/:id/activity", { preHandler: [requirePermission("media.view"), requirePermission("logs.view")], schema: { params: z.object({ id: uuid }) } }, async (request, reply) => {
    const exists = await prisma.media.findUnique({ where: { id: request.params.id }, select: { id: true } });
    if (!exists) return reply.code(404).send({ message: "Media item not found" });
    return prisma.auditLog.findMany({ where: { entityType: "media", entityId: request.params.id }, select: { id: true, action: true, metadata: true, createdAt: true, user: { select: { id: true, username: true } } }, orderBy: { createdAt: "desc" }, take: 100 });
  });
  app.patch("/media/:id", { preHandler: requirePermission("media.edit"), schema: { params: z.object({ id: uuid }), body: metadataInput } }, async (request, reply) => {
    const actorId = actor(request); const mediaId = request.params.id;
    const current = await prisma.media.findUnique({ where: { id: mediaId }, select: { id: true, status: true } });
    if (!current) return reply.code(404).send({ message: "Media item not found" });
    if (current.status === MediaStatus.ARCHIVED) return reply.code(409).send({ message: "Archived media cannot be edited" });
    const { alt_en, alt_bn, caption_en, caption_bn, width, height, focusX, focusY, credit, copyright, source, license } = request.body;
    const data: Prisma.MediaUpdateInput = { ...(width !== undefined ? { width } : {}), ...(height !== undefined ? { height } : {}), ...(focusX !== undefined ? { focusX } : {}), ...(focusY !== undefined ? { focusY } : {}), ...(credit !== undefined ? { credit } : {}), ...(copyright !== undefined ? { copyright } : {}), ...(source !== undefined ? { source } : {}), ...(license !== undefined ? { license } : {}) };
    const translations = ([{ languageCode: "en", altText: alt_en, caption: caption_en }, { languageCode: "bn", altText: alt_bn, caption: caption_bn }]).filter((row) => row.altText !== undefined || row.caption !== undefined);
    const media = await prisma.$transaction(async (tx) => {
      const updated = await tx.media.update({ where: { id: mediaId }, data: { ...data, ...(translations.length ? { translations: { upsert: translations.map((row) => ({ where: { mediaId_languageCode: { mediaId, languageCode: row.languageCode } }, create: { languageCode: row.languageCode, altText: row.altText ?? null, caption: row.caption ?? null }, update: { ...(row.altText !== undefined ? { altText: row.altText } : {}), ...(row.caption !== undefined ? { caption: row.caption } : {}) } })) } } : {}) }, include: mediaInclude });
      await audit("media.updated", actorId, "media", mediaId, { changedFields: Object.keys(request.body) }, tx);
      await eventBus.publish(EventTypes.MediaUpdated, { mediaId, changedFields: Object.keys(request.body) }, actorId, tx);
      return updated;
    });
    return serialize(media);
  });
  app.post("/media/:id/approve", { preHandler: requirePermission("media.approve"), schema: { params: z.object({ id: uuid }) } }, async (request, reply) => updateReview(request.params.id, MediaStatus.ACTIVE, actor(request), reply));
  app.post("/media/:id/reject", { preHandler: requirePermission("media.approve"), schema: { params: z.object({ id: uuid }), body: z.object({ reason: z.string().trim().max(2000).optional() }).strict().optional() } }, async (request, reply) => updateReview(request.params.id, MediaStatus.REJECTED, actor(request), reply, request.body?.reason));
  app.delete("/media/:id", { preHandler: requirePermission("media.delete"), schema: { params: z.object({ id: uuid }) } }, async (request, reply) => {
    const actorId = actor(request); const mediaId = request.params.id;
    const current = await prisma.media.findUnique({ where: { id: mediaId }, select: { id: true, status: true } });
    if (!current) return reply.code(404).send({ message: "Media item not found" });
    if (current.status === MediaStatus.ARCHIVED) return reply.code(409).send({ message: "Media item is already archived" });
    await prisma.$transaction(async (tx) => {
      await tx.media.update({ where: { id: mediaId }, data: { status: MediaStatus.ARCHIVED } });
      await audit("media.deleted", actorId, "media", mediaId, { archived: true }, tx);
      await eventBus.publish(EventTypes.MediaDeleted, { mediaId, archived: true }, actorId, tx);
    });
    return reply.code(204).send();
  });
};

async function updateReview(mediaId: string, status: MediaStatus, actorId: string, reply: FastifyReply, reason?: string) {
  const current = await prisma.media.findUnique({ where: { id: mediaId }, select: { id: true, status: true } });
  if (!current) return reply.code(404).send({ message: "Media item not found" });
  if (current.status !== MediaStatus.PENDING) return reply.code(409).send({ message: "Only pending media can be reviewed" });
  const action = status === MediaStatus.ACTIVE ? "media.approved" : "media.rejected";
  const media = await prisma.$transaction(async (tx) => {
    const updated = await tx.media.update({ where: { id: mediaId }, data: { status, approvedById: actorId, approvedAt: new Date() }, include: mediaInclude });
    await audit(action, actorId, "media", mediaId, reason ? { reason } : {}, tx);
    await eventBus.publish(status === MediaStatus.ACTIVE ? EventTypes.MediaApproved : EventTypes.MediaRejected, { mediaId, approverId: actorId, userId: updated.uploadedById, ...(reason ? { reason } : {}) }, actorId, tx);
    return updated;
  });
  return serialize(media);
}

export default routes;
