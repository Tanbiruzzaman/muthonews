import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { AuthorType, Prisma, RecordStatus } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db/prisma.js";
import { requirePermission } from "../middleware/require-permission.js";
import { audit } from "../services/auth.service.js";
import { eventBus, EventTypes } from "../events/event-bus.js";

const uuid = z.string().uuid();
const actor = (request: { user?: unknown }) => (request.user as { sub: string }).sub;
const input = z.object({
  slug: z.string().trim().min(1).max(180).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  englishName: z.string().trim().min(1).max(200), bengaliName: z.string().trim().min(1).max(200),
  englishBio: z.string().max(20000).nullable().optional(), bengaliBio: z.string().max(20000).nullable().optional(),
  avatarMediaId: uuid.nullable().optional(), status: z.nativeEnum(RecordStatus).optional(), type: z.nativeEnum(AuthorType).default(AuthorType.PERSON),
}).strict();
const authorInclude = { avatar: { select: { id: true, publicUrl: true, originalFilename: true } }, _count: { select: { users: true, articles: { where: { status: "PUBLISHED" } } } } } satisfies Prisma.AuthorInclude;
function isUnique(error: unknown) { return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"; }

const routes: FastifyPluginAsyncZod = async (app) => {
  app.get("/authors", { preHandler: requirePermission("author.view"), schema: { querystring: z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(20), q: z.string().trim().max(120).optional(), status: z.nativeEnum(RecordStatus).optional(), type: z.nativeEnum(AuthorType).optional() }) } }, async (request) => {
    const { page, limit, q, status, type } = request.query;
    const where: Prisma.AuthorWhereInput = { ...(status ? { status } : {}), ...(type ? { type } : {}), ...(q ? { OR: [{ englishName: { contains: q, mode: "insensitive" } }, { bengaliName: { contains: q } }, { slug: { contains: q, mode: "insensitive" } }] } : {}) };
    const [total, items] = await prisma.$transaction([prisma.author.count({ where }), prisma.author.findMany({ where, include: authorInclude, orderBy: { createdAt: "desc" }, skip: (page - 1) * limit, take: limit })]);
    return { items, page, limit, total, pages: Math.ceil(total / limit) };
  });
  app.post("/authors", { preHandler: requirePermission("author.create"), schema: { body: input } }, async (request, reply) => {
    const actorId = actor(request);
    try {
      const author = await prisma.$transaction(async (tx) => {
        const created = await tx.author.create({ data: request.body, include: authorInclude });
        await audit("author.created", actorId, "author", created.id, {}, tx);
        await eventBus.publish(EventTypes.AuthorCreated, { authorId: created.id, slug: created.slug, type: created.type }, actorId, tx);
        return created;
      });
      return reply.code(201).send(author);
    } catch (error) { if (isUnique(error)) return reply.code(409).send({ message: "An author with that slug already exists" }); throw error; }
  });
  app.get("/authors/:id", { preHandler: requirePermission("author.view"), schema: { params: z.object({ id: uuid }) } }, async (request, reply) => {
    const author = await prisma.author.findUnique({ where: { id: request.params.id }, include: { ...authorInclude, users: { where: { user: { deletedAt: null } }, include: { user: { select: { id: true, username: true, email: true, status: true } } }, orderBy: { assignedAt: "desc" } } } });
    if (!author) return reply.code(404).send({ message: "Author not found" });
    return author;
  });
  app.get("/authors/:id/activity", { preHandler: [requirePermission("author.view"), requirePermission("logs.view")], schema: { params: z.object({ id: uuid }) } }, async (request, reply) => {
    const exists = await prisma.author.findUnique({ where: { id: request.params.id }, select: { id: true } });
    if (!exists) return reply.code(404).send({ message: "Author not found" });
    return prisma.auditLog.findMany({ where: { entityType: "author", entityId: request.params.id }, select: { id: true, action: true, metadata: true, createdAt: true, user: { select: { id: true, username: true } } }, orderBy: { createdAt: "desc" }, take: 100 });
  });
  app.get("/authors/assignable-users", { preHandler: requirePermission("author.assign") }, async () => prisma.user.findMany({ where: { deletedAt: null, status: RecordStatus.ACTIVE }, select: { id: true, username: true, email: true }, orderBy: { username: "asc" } }));
  app.patch("/authors/:id", { preHandler: requirePermission("author.edit"), schema: { params: z.object({ id: uuid }), body: input.partial().refine((body) => Object.keys(body).length > 0, "At least one author field is required") } }, async (request, reply) => {
    const actorId = actor(request); const authorId = request.params.id;
    try {
      const author = await prisma.$transaction(async (tx) => {
        const updated = await tx.author.update({ where: { id: authorId }, data: request.body, include: authorInclude });
        await audit("author.updated", actorId, "author", authorId, { changedFields: Object.keys(request.body) }, tx);
        await eventBus.publish(EventTypes.AuthorUpdated, { authorId, changedFields: Object.keys(request.body) }, actorId, tx);
        return updated;
      });
      return author;
    } catch (error) { if (isUnique(error)) return reply.code(409).send({ message: "An author with that slug already exists" }); if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") return reply.code(404).send({ message: "Author not found" }); throw error; }
  });
  app.post("/authors/:id/block", { preHandler: requirePermission("author.edit"), schema: { params: z.object({ id: uuid }) } }, async (request, reply) => setStatus(request.params.id, RecordStatus.BLOCKED, actor(request), reply));
  app.post("/authors/:id/unblock", { preHandler: requirePermission("author.edit"), schema: { params: z.object({ id: uuid }) } }, async (request, reply) => setStatus(request.params.id, RecordStatus.ACTIVE, actor(request), reply));
  app.post("/authors/:id/users/:userId", { preHandler: requirePermission("author.assign"), schema: { params: z.object({ id: uuid, userId: uuid }) } }, async (request, reply) => {
    const actorId = actor(request); const { id: authorId, userId } = request.params;
    const [author, user] = await prisma.$transaction([prisma.author.findFirst({ where: { id: authorId, status: RecordStatus.ACTIVE }, select: { id: true, englishName: true } }), prisma.user.findFirst({ where: { id: userId, deletedAt: null, status: RecordStatus.ACTIVE }, select: { id: true, username: true } })]);
    if (!author) return reply.code(404).send({ message: "Active author not found" });
    if (!user) return reply.code(404).send({ message: "Active user not found" });
    const result = await prisma.$transaction(async (tx) => {
      const created = await tx.userAuthor.createMany({ data: [{ authorId, userId, assignedBy: actorId }], skipDuplicates: true });
      if (created.count) { await audit("author.user.assigned", actorId, "author", authorId, { userId, username: user.username }, tx); await eventBus.publish(EventTypes.AuthorUserAssigned, { authorId, userId }, actorId, tx); }
      return created;
    });
    return reply.code(result.count ? 201 : 200).send({ authorId, userId, assigned: result.count > 0 });
  });
  app.delete("/authors/:id/users/:userId", { preHandler: requirePermission("author.revoke"), schema: { params: z.object({ id: uuid, userId: uuid }) } }, async (request, reply) => {
    const actorId = actor(request); const { id: authorId, userId } = request.params;
    const result = await prisma.$transaction(async (tx) => {
      const deleted = await tx.userAuthor.deleteMany({ where: { authorId, userId } });
      if (deleted.count) { await audit("author.user.revoked", actorId, "author", authorId, { userId }, tx); await eventBus.publish(EventTypes.AuthorUserRevoked, { authorId, userId }, actorId, tx); }
      return deleted;
    });
    if (!result.count) return reply.code(404).send({ message: "Author user assignment not found" });
    return reply.code(204).send();
  });
  app.delete("/authors/:id", { preHandler: requirePermission("author.delete"), schema: { params: z.object({ id: uuid }) } }, async (request, reply) => {
    const actorId = actor(request); const authorId = request.params.id;
    const author = await prisma.author.findUnique({ where: { id: authorId }, select: { id: true, status: true, _count: { select: { articles: { where: { status: "PUBLISHED" } } } } } });
    if (!author) return reply.code(404).send({ message: "Author not found" });
    if (author.status === RecordStatus.INACTIVE) return reply.code(409).send({ message: "Author is already inactive" });
    await prisma.$transaction(async (tx) => {
      await tx.author.update({ where: { id: authorId }, data: { status: RecordStatus.INACTIVE } });
      await audit("author.deleted", actorId, "author", authorId, { softDeleted: true, publishedContent: author._count.articles }, tx);
      await eventBus.publish(EventTypes.AuthorDeleted, { authorId, softDeleted: true, publishedContent: author._count.articles }, actorId, tx);
    });
    return reply.code(204).send();
  });
};

async function setStatus(authorId: string, status: RecordStatus, actorId: string, reply: import("fastify").FastifyReply) {
  const current = await prisma.author.findUnique({ where: { id: authorId }, select: { id: true, status: true } });
  if (!current) return reply.code(404).send({ message: "Author not found" });
  if (current.status === RecordStatus.INACTIVE) return reply.code(409).send({ message: "Inactive authors cannot be changed" });
  if (current.status === status) return reply.code(409).send({ message: `Author is already ${status.toLowerCase()}` });
  const blocked = status === RecordStatus.BLOCKED;
  await prisma.$transaction(async (tx) => {
    await tx.author.update({ where: { id: authorId }, data: { status } });
    await audit(blocked ? "author.blocked" : "author.unblocked", actorId, "author", authorId, {}, tx);
    await eventBus.publish(blocked ? EventTypes.AuthorBlocked : EventTypes.AuthorUnblocked, { authorId }, actorId, tx);
  });
  return { id: authorId, status };
}

export default routes;
