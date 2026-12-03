import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { FastifyReply } from "fastify";
import { CategoryStatus, Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db/prisma.js";
import { requirePermission } from "../middleware/require-permission.js";
import { audit } from "../services/auth.service.js";
import { eventBus, EventTypes } from "../events/event-bus.js";

class CategoryInputError extends Error {}

const uuid = z.string().uuid();
const actor = (request: { user?: unknown }) => (request.user as { sub: string }).sub;
const categoryFields = {
  slug: z.string().trim().min(1).max(180).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  name_en: z.string().trim().min(1).max(200), name_bn: z.string().trim().min(1).max(200),
  description_en: z.string().max(20000).nullable().optional(), description_bn: z.string().max(20000).nullable().optional(),
  meta_title_en: z.string().max(300).nullable().optional(), meta_title_bn: z.string().max(300).nullable().optional(),
  meta_description_en: z.string().max(20000).nullable().optional(), meta_description_bn: z.string().max(20000).nullable().optional(),
  parentId: uuid.nullable().optional(),
};
const createInput = z.object(categoryFields).strict();
const patchInput = z.object(categoryFields).partial().strict().refine((body) => Object.keys(body).length > 0, "Provide at least one category field");
const listQuery = z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(20), q: z.string().trim().max(120).optional(), status: z.nativeEnum(CategoryStatus).optional() });
const categoryInclude = { translations: true, parent: { include: { translations: true } }, _count: { select: { children: true, articleCategories: { where: { article: { status: "PUBLISHED" } } } } } } satisfies Prisma.CategoryInclude;
type Translation = { languageCode: string; name: string; description: string | null; metaTitle: string | null; metaDescription: string | null };
function localized(translations: Translation[], language: "en" | "bn") { return translations.find((translation) => translation.languageCode === language); }
function serializeCategory(category: Prisma.CategoryGetPayload<{ include: typeof categoryInclude }>) {
  const en = localized(category.translations, "en"); const bn = localized(category.translations, "bn");
  const parentEn = category.parent ? localized(category.parent.translations, "en") : undefined;
  const parentBn = category.parent ? localized(category.parent.translations, "bn") : undefined;
  return {
    id: category.id, slug: category.slug, status: category.status, parentId: category.parentId, createdAt: category.createdAt, updatedAt: category.updatedAt,
    name_en: en?.name ?? "", name_bn: bn?.name ?? "", description_en: en?.description ?? null, description_bn: bn?.description ?? null,
    meta_title_en: en?.metaTitle ?? null, meta_title_bn: bn?.metaTitle ?? null, meta_description_en: en?.metaDescription ?? null, meta_description_bn: bn?.metaDescription ?? null,
    parent: category.parent ? { id: category.parent.id, slug: category.parent.slug, name_en: parentEn?.name ?? "", name_bn: parentBn?.name ?? "" } : null,
    articleCount: category._count.articleCategories, childCount: category._count.children,
  };
}
function uniqueViolation(error: unknown) { return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"; }
async function lockHierarchy(tx: Prisma.TransactionClient) { await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(7241938023::bigint)`); }
async function validateParent(tx: Prisma.TransactionClient, categoryId: string | undefined, parentId: string | null | undefined) {
  if (!parentId) return;
  if (categoryId === parentId) throw new CategoryInputError("A category cannot be its own parent");
  const seen = new Set<string>(); let currentId: string | null = parentId;
  while (currentId) {
    if (currentId === categoryId) throw new CategoryInputError("The selected parent would create a category hierarchy loop");
    if (seen.has(currentId)) throw new CategoryInputError("The existing category hierarchy contains a loop");
    seen.add(currentId);
    const parent: { id: string; parentId: string | null; status: CategoryStatus } | null = await tx.category.findUnique({ where: { id: currentId }, select: { id: true, parentId: true, status: true } });
    if (!parent) throw new CategoryInputError("Parent category not found");
    if (parent.status === CategoryStatus.INACTIVE || parent.status === CategoryStatus.REJECTED) throw new CategoryInputError("A rejected or inactive category cannot be a parent");
    currentId = parent.parentId;
  }
}
function translationRows(data: z.infer<typeof createInput>) {
  return [
    { languageCode: "en", name: data.name_en, description: data.description_en ?? null, metaTitle: data.meta_title_en ?? null, metaDescription: data.meta_description_en ?? null },
    { languageCode: "bn", name: data.name_bn, description: data.description_bn ?? null, metaTitle: data.meta_title_bn ?? null, metaDescription: data.meta_description_bn ?? null },
  ];
}

const routes: FastifyPluginAsyncZod = async (app) => {
  app.get("/categories", { preHandler: requirePermission("category.view"), schema: { querystring: listQuery } }, async (request) => {
    const { page, limit, q, status } = request.query;
    const where: Prisma.CategoryWhereInput = { ...(status ? { status } : {}), ...(q ? { OR: [{ slug: { contains: q, mode: "insensitive" } }, { translations: { some: { name: { contains: q, mode: "insensitive" } } } }] } : {}) };
    const [total, items] = await prisma.$transaction([prisma.category.count({ where }), prisma.category.findMany({ where, include: categoryInclude, orderBy: [{ parentId: "asc" }, { slug: "asc" }], skip: (page - 1) * limit, take: limit })]);
    return { items: items.map(serializeCategory), page, limit, total, pages: Math.ceil(total / limit) };
  });
  app.post("/categories", { preHandler: requirePermission("category.create"), schema: { body: createInput } }, async (request, reply) => {
    const actorId = actor(request);
    try {
      const category = await prisma.$transaction(async (tx) => {
        await lockHierarchy(tx); await validateParent(tx, undefined, request.body.parentId);
        const created = await tx.category.create({ data: { slug: request.body.slug, parentId: request.body.parentId ?? null, status: CategoryStatus.PENDING, translations: { create: translationRows(request.body) } }, include: categoryInclude });
        await audit("category.created", actorId, "category", created.id, {}, tx);
        await eventBus.publish(EventTypes.CategoryCreated, { categoryId: created.id, slug: created.slug }, actorId, tx);
        await audit("category.submitted", actorId, "category", created.id, {}, tx);
        await eventBus.publish(EventTypes.CategorySubmitted, { categoryId: created.id }, actorId, tx);
        return created;
      });
      return reply.code(201).send(serializeCategory(category));
    } catch (error) { if (uniqueViolation(error)) return reply.code(409).send({ message: "A category with that slug already exists" }); if (error instanceof CategoryInputError) return reply.code(400).send({ message: error.message }); throw error; }
  });
  app.get("/categories/:id", { preHandler: requirePermission("category.view"), schema: { params: z.object({ id: uuid }) } }, async (request, reply) => {
    const category = await prisma.category.findUnique({ where: { id: request.params.id }, include: { ...categoryInclude, children: { select: { id: true, slug: true, status: true, translations: true } } } });
    if (!category) return reply.code(404).send({ message: "Category not found" });
    return { ...serializeCategory(category), children: category.children.map((child) => ({ id: child.id, slug: child.slug, status: child.status, name_en: localized(child.translations, "en")?.name ?? "", name_bn: localized(child.translations, "bn")?.name ?? "" })) };
  });
  app.get("/categories/:id/activity", { preHandler: [requirePermission("category.view"), requirePermission("logs.view")], schema: { params: z.object({ id: uuid }) } }, async (request, reply) => {
    const exists = await prisma.category.findUnique({ where: { id: request.params.id }, select: { id: true } });
    if (!exists) return reply.code(404).send({ message: "Category not found" });
    return prisma.auditLog.findMany({ where: { entityType: "category", entityId: request.params.id }, select: { id: true, action: true, metadata: true, createdAt: true, user: { select: { id: true, username: true } } }, orderBy: { createdAt: "desc" }, take: 100 });
  });
  app.patch("/categories/:id", { preHandler: requirePermission("category.edit"), schema: { params: z.object({ id: uuid }), body: patchInput } }, async (request, reply) => {
    const actorId = actor(request); const categoryId = request.params.id;
    try {
      const category = await prisma.$transaction(async (tx) => {
        await lockHierarchy(tx);
        const current = await tx.category.findUnique({ where: { id: categoryId }, include: { translations: true } });
        if (!current) return null;
        if (current.status === CategoryStatus.INACTIVE) throw new CategoryInputError("Inactive categories cannot be edited");
        const parentId = Object.hasOwn(request.body, "parentId") ? request.body.parentId ?? null : current.parentId;
        await validateParent(tx, categoryId, parentId);
        const get = (language: "en" | "bn", field: "name" | "description" | "metaTitle" | "metaDescription") => {
          const translation = localized(current.translations, language);
          const inputKey = ({ name: language === "en" ? "name_en" : "name_bn", description: language === "en" ? "description_en" : "description_bn", metaTitle: language === "en" ? "meta_title_en" : "meta_title_bn", metaDescription: language === "en" ? "meta_description_en" : "meta_description_bn" })[field] as keyof typeof request.body;
          return Object.hasOwn(request.body, inputKey) ? (request.body[inputKey] as string | null | undefined) ?? null : translation?.[field] ?? null;
        };
        const nameEn = get("en", "name"); const nameBn = get("bn", "name");
        if (!nameEn?.trim() || !nameBn?.trim()) throw new CategoryInputError("English and Bengali names are both required");
        const rows = (["en", "bn"] as const).map((languageCode) => ({ languageCode, name: get(languageCode, "name")!, description: get(languageCode, "description"), metaTitle: get(languageCode, "metaTitle"), metaDescription: get(languageCode, "metaDescription") }));
        const updated = await tx.category.update({ where: { id: categoryId }, data: { ...(request.body.slug ? { slug: request.body.slug } : {}), parentId, status: CategoryStatus.PENDING, translations: { upsert: rows.map((row) => ({ where: { categoryId_languageCode: { categoryId, languageCode: row.languageCode } }, create: row, update: { name: row.name, description: row.description, metaTitle: row.metaTitle, metaDescription: row.metaDescription } })) } }, include: categoryInclude });
        await audit("category.updated", actorId, "category", categoryId, { changedFields: Object.keys(request.body), submittedForApproval: true }, tx);
        await eventBus.publish(EventTypes.CategoryUpdated, { categoryId, changedFields: Object.keys(request.body) }, actorId, tx);
        await audit("category.submitted", actorId, "category", categoryId, {}, tx);
        await eventBus.publish(EventTypes.CategorySubmitted, { categoryId, reason: "updated" }, actorId, tx);
        return updated;
      });
      if (!category) return reply.code(404).send({ message: "Category not found" });
      return serializeCategory(category);
    } catch (error) { if (uniqueViolation(error)) return reply.code(409).send({ message: "A category with that slug already exists" }); if (error instanceof CategoryInputError) return reply.code(400).send({ message: error.message }); throw error; }
  });
  app.post("/categories/:id/approve", { preHandler: requirePermission("category.approve"), schema: { params: z.object({ id: uuid }) } }, async (request, reply) => changeReviewStatus(request.params.id, CategoryStatus.ACTIVE, actor(request), reply));
  app.post("/categories/:id/reject", { preHandler: requirePermission("category.approve"), schema: { params: z.object({ id: uuid }), body: z.object({ reason: z.string().trim().max(2000).optional() }).strict().optional() } }, async (request, reply) => changeReviewStatus(request.params.id, CategoryStatus.REJECTED, actor(request), reply, request.body?.reason));
  app.delete("/categories/:id", { preHandler: requirePermission("category.delete"), schema: { params: z.object({ id: uuid }) } }, async (request, reply) => {
    const actorId = actor(request); const categoryId = request.params.id;
    const category = await prisma.category.findUnique({ where: { id: categoryId }, select: { id: true, status: true, _count: { select: { articleCategories: { where: { article: { status: "PUBLISHED" } } } } } } });
    if (!category) return reply.code(404).send({ message: "Category not found" });
    if (category.status === CategoryStatus.INACTIVE) return reply.code(409).send({ message: "Category is already inactive" });
    await prisma.$transaction(async (tx) => {
      await tx.category.update({ where: { id: categoryId }, data: { status: CategoryStatus.INACTIVE } });
      await audit("category.deleted", actorId, "category", categoryId, { softDeleted: true, publishedArticles: category._count.articleCategories }, tx);
      await eventBus.publish(EventTypes.CategoryDeleted, { categoryId, softDeleted: true }, actorId, tx);
    });
    return reply.code(204).send();
  });
};

async function changeReviewStatus(categoryId: string, status: CategoryStatus, actorId: string, reply: FastifyReply, reason?: string) {
  const current = await prisma.category.findUnique({ where: { id: categoryId }, select: { id: true, status: true } });
  if (!current) return reply.code(404).send({ message: "Category not found" });
  if (current.status === CategoryStatus.INACTIVE) return reply.code(409).send({ message: "Inactive categories cannot be reviewed" });
  if (current.status === status) return reply.code(409).send({ message: `Category is already ${status.toLowerCase()}` });
  if (current.status === CategoryStatus.ACTIVE) return reply.code(409).send({ message: "Active categories must be edited and resubmitted before review" });
  const action = status === CategoryStatus.ACTIVE ? "category.approved" : "category.rejected";
  const category = await prisma.$transaction(async (tx) => {
    const updated = await tx.category.update({ where: { id: categoryId }, data: { status } });
    await audit(action, actorId, "category", categoryId, reason ? { reason } : {}, tx);
    await eventBus.publish(status === CategoryStatus.ACTIVE ? EventTypes.CategoryApproved : EventTypes.CategoryRejected, { categoryId, ...(reason ? { reason } : {}) }, actorId, tx);
    return updated;
  });
  return { id: category.id, slug: category.slug, status: category.status };
}

export default routes;
