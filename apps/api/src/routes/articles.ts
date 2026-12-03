import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { ArticleStatus, FeaturedMediaMode, MediaStatus, MediaType, Prisma, RecordStatus } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db/prisma.js";
import { requirePermission, userHasPermission } from "../middleware/require-permission.js";
import { authenticate } from "../middleware/authenticate.js";
import { audit } from "../services/auth.service.js";
import { eventBus, EventTypes } from "../events/event-bus.js";

const uuid = z.string().uuid();
const actor = (request: { user?: unknown }) => (request.user as { sub: string }).sub;
const translationInput = z.object({ title: z.string().trim().max(300).nullable().optional(), summary: z.string().max(50000).nullable().optional(), body: z.string().max(2_000_000).nullable().optional(), seoTitle: z.string().max(300).nullable().optional(), seoDescription: z.string().max(50000).nullable().optional(), slug: z.string().trim().max(220).nullable().optional() }).strict();
const translationsInput = z.object({ en: translationInput.nullable().optional(), bn: translationInput.nullable().optional() }).strict();
const createInput = z.object({ translations: translationsInput.optional(), authorId: uuid.nullable().optional(), coAuthorIds: z.array(uuid).max(20).optional(), categoryIds: z.array(uuid).max(50).optional(), featuredMediaMode: z.nativeEnum(FeaturedMediaMode).optional(), featuredMediaSharedId: uuid.nullable().optional(), featuredMediaEnId: uuid.nullable().optional(), featuredMediaBnId: uuid.nullable().optional() }).strict();
const patchInput = createInput.refine((body) => Object.keys(body).length > 0, "Provide at least one draft field");
const listQuery = z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(20), q: z.string().trim().max(160).optional(), status: z.nativeEnum(ArticleStatus).optional() });
const articleInclude = { translations: { orderBy: { languageCode: "asc" } }, author: { select: { id: true, slug: true, englishName: true, bengaliName: true, status: true } }, coAuthors: { include: { author: { select: { id: true, slug: true, englishName: true, bengaliName: true } } }, orderBy: { displayOrder: "asc" } }, categories: { include: { category: { include: { translations: true } } } }, featuredMediaShared: { select: { id: true, publicUrl: true, originalFilename: true, status: true } }, featuredMediaEn: { select: { id: true, publicUrl: true, originalFilename: true, status: true } }, featuredMediaBn: { select: { id: true, publicUrl: true, originalFilename: true, status: true } }, creatorUser: { select: { id: true, username: true } }, publisherUser: { select: { id: true, username: true } }, scheduledByUser: { select: { id: true, username: true } }, editors: { include: { user: { select: { id: true, username: true } } }, orderBy: { lastEditedAt: "desc" } } } satisfies Prisma.ArticleInclude;
type ArticlePayload = Prisma.ArticleGetPayload<{ include: typeof articleInclude }>;
const categoryName = (translations: { languageCode: string; name: string }[], language: string) => translations.find((item) => item.languageCode === language)?.name ?? "";
function output(article: ArticlePayload) {
  const translations = Object.fromEntries(article.translations.map(({ languageCode, title, summary, body, seoTitle, seoDescription, slug }) => [languageCode, { language: languageCode, title, summary, body, seoTitle, seoDescription, slug }])) as Record<string, unknown>;
  const translationStatus = Object.fromEntries((["en", "bn"] as const).map((language) => { const value = article.translations.find((item) => item.languageCode === language); return [language, value?.title?.trim() && value.body?.trim() ? "COMPLETE" : "MISSING"]; }));
  const checks = {
    title: article.translations.some((item) => Boolean(item.title?.trim())),
    body: article.translations.some((item) => Boolean(item.body?.trim())),
    author: Boolean(article.authorId),
    category: article.categories.length > 0,
  };
  return {
    id: article.id, status: article.status, creatorUserId: article.creatorUserId, publisherUserId: article.publisherUserId, rejectionReason: article.rejectionReason,
    scheduledAt: article.scheduledAt, publishedAt: article.publishedAt, featuredMediaMode: article.featuredMediaMode,
    featuredMediaSharedId: article.featuredMediaSharedId, featuredMediaEnId: article.featuredMediaEnId, featuredMediaBnId: article.featuredMediaBnId,
    breakingEnabled: article.breakingEnabled, breakingPriority: article.breakingPriority, breakingStartAt: article.breakingStartAt, breakingEndAt: article.breakingEndAt, breakingTitleEn: article.breakingTitleEn, breakingTitleBn: article.breakingTitleBn,
    featuredMediaShared: article.featuredMediaShared, featuredMediaEn: article.featuredMediaEn, featuredMediaBn: article.featuredMediaBn,
    authorId: article.authorId, author: article.author,
    coAuthorIds: article.coAuthors.map(({ authorId }) => authorId),
    coAuthors: article.coAuthors.map(({ author }) => author),
    categoryIds: article.categories.map(({ category }) => category.id), categories: article.categories.map(({ category }) => ({ id: category.id, slug: category.slug, status: category.status, name_en: categoryName(category.translations, "en"), name_bn: categoryName(category.translations, "bn") })),
    translations, translationStatus: { en: translationStatus.en, bn: translationStatus.bn, overall: translationStatus.en === "COMPLETE" && translationStatus.bn === "COMPLETE" ? "COMPLETE" : "INCOMPLETE" },
    readiness: { ready: Object.values(checks).every(Boolean), checks },
    creator: article.creatorUser, publisher: article.publisherUser, scheduledBy: article.scheduledByUser,
    editors: article.editors.map(({ user, firstEditedAt, lastEditedAt }) => ({ user, firstEditedAt, lastEditedAt })),
    createdAt: article.createdAt, updatedAt: article.updatedAt, deletedAt: article.deletedAt,
  };
}
function nonemptyTranslation(value: z.infer<typeof translationInput> | null | undefined) { return Boolean(value && Object.values(value).some((item) => typeof item === "string" && item.trim().length > 0)); }
function slugify(title: string, language: string, articleId: string) { const slug = title.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 190); return slug || `draft-${articleId.slice(0, 8)}-${language}`; }
function uniqueError(error: unknown) { return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"; }
async function validateAuthor(authorId: string | null | undefined, userId: string) {
  if (!authorId) return;
  const author = await prisma.author.findFirst({ where: { id: authorId, status: RecordStatus.ACTIVE, users: { some: { userId } } }, select: { id: true } });
  if (!author) throw new Error("Selected author must be active and assigned to your user account");
}
async function validateCoAuthors(authorIds: string[] | undefined, userId: string, primaryAuthorId?: string | null) {
  if (!authorIds) return;
  if (new Set(authorIds).size !== authorIds.length || (primaryAuthorId && authorIds.includes(primaryAuthorId))) throw new Error("Authors must be unique and distinct from the primary author");
  const count = await prisma.author.count({ where: { id: { in: authorIds }, status: RecordStatus.ACTIVE, users: { some: { userId } } } });
  if (count !== authorIds.length) throw new Error("All selected co-authors must be active and assigned to your user account");
}
async function validateCategories(categoryIds: string[] | undefined) {
  if (!categoryIds) return;
  if (new Set(categoryIds).size !== categoryIds.length) throw new Error("A category can only be selected once");
  const count = await prisma.category.count({ where: { id: { in: categoryIds }, status: "ACTIVE" } });
  if (count !== categoryIds.length) throw new Error("All selected categories must be active");
}
async function validateFeaturedMedia(mode: FeaturedMediaMode, sharedId?: string | null, enId?: string | null, bnId?: string | null) {
  const ids = mode === FeaturedMediaMode.SHARED ? [sharedId] : [enId, bnId];
  const selected = ids.filter((id): id is string => Boolean(id));
  if (new Set(selected).size !== selected.length) throw new Error("Featured images must be distinct in language-specific mode");
  if (!selected.length) return;
  const count = await prisma.media.count({ where: { id: { in: selected }, status: MediaStatus.ACTIVE, mediaType: MediaType.IMAGE } });
  if (count !== selected.length) throw new Error("Featured images must be approved active images");
}
function eventDelta(oldValue: unknown, newValue: unknown) { return JSON.stringify(oldValue) !== JSON.stringify(newValue); }
async function articleRecipients(articleId: string) {
  const editors = await prisma.articleEditor.findMany({ where: { articleId }, select: { userId: true } });
  return editors.map(({ userId }) => userId);
}
async function reviewerRecipients() {
  const reviewers = await prisma.user.findMany({ where: { status: RecordStatus.ACTIVE, deletedAt: null, roles: { some: { role: { status: RecordStatus.ACTIVE, permissions: { some: { permission: { name: "article.approve", status: RecordStatus.ACTIVE } } } } } } }, select: { id: true } });
  return reviewers.map(({ id }) => id);
}
async function workflowAudit(action: string, eventType: typeof EventTypes[keyof typeof EventTypes], userId: string | null, articleId: string, metadata: Record<string, unknown> = {}, userIds: string[] = [], tx: Prisma.TransactionClient = prisma) {
  await audit(action, userId, "article", articleId, metadata, tx);
  await eventBus.publish(eventType, { articleId, ...metadata, ...(userIds.length ? { userIds } : {}) }, userId ?? undefined, tx);
}

const routes: FastifyPluginAsyncZod = async (app) => {
  app.get("/articles/options", async (request, reply) => {
    try { await authenticate(request, reply); } catch { return reply.code(401).send({ message: "Authentication required" }); }
    const userId = actor(request);
    if (!(await userHasPermission(userId, "article.create")) && !(await userHasPermission(userId, "article.edit")) && !(await userHasPermission(userId, "article.view"))) return reply.code(403).send({ message: "Missing article view, create, or edit permission" });
    const [authors, categories, media] = await Promise.all([
      prisma.author.findMany({ where: { status: RecordStatus.ACTIVE, users: { some: { userId } } }, select: { id: true, englishName: true, bengaliName: true }, orderBy: { englishName: "asc" } }),
      prisma.category.findMany({ where: { status: "ACTIVE" }, include: { translations: true }, orderBy: { slug: "asc" } }),
      prisma.media.findMany({ where: { status: MediaStatus.ACTIVE, mediaType: MediaType.IMAGE }, select: { id: true, publicUrl: true, originalFilename: true, width: true, height: true, credit: true, translations: { select: { languageCode: true, altText: true, caption: true } } }, orderBy: { createdAt: "desc" }, take: 100 }),
    ]);
    return { authors, categories: categories.map((category) => ({ id: category.id, slug: category.slug, name_en: category.translations.find((item) => item.languageCode === "en")?.name ?? "", name_bn: category.translations.find((item) => item.languageCode === "bn")?.name ?? "" })), media: media.map((item) => ({ id: item.id, publicUrl: item.publicUrl, originalFilename: item.originalFilename, width: item.width, height: item.height, credit: item.credit, alt_en: item.translations.find((translation) => translation.languageCode === "en")?.altText ?? "", alt_bn: item.translations.find((translation) => translation.languageCode === "bn")?.altText ?? "" })) };
  });
  app.get("/articles", { preHandler: requirePermission("article.view"), schema: { querystring: listQuery } }, async (request) => {
    const { page, limit, q, status } = request.query;
    const where: Prisma.ArticleWhereInput = { deletedAt: null, ...(status ? { status } : {}), ...(q ? { OR: [{ translations: { some: { title: { contains: q, mode: "insensitive" } } } }, { translations: { some: { slug: { contains: q, mode: "insensitive" } } } }] } : {}) };
    const [total, items] = await prisma.$transaction([prisma.article.count({ where }), prisma.article.findMany({ where, include: articleInclude, orderBy: { updatedAt: "desc" }, skip: (page - 1) * limit, take: limit })]);
    return { items: items.map(output), page, limit, total, pages: Math.ceil(total / limit) };
  });
  app.post("/articles", { preHandler: requirePermission("article.create"), schema: { body: createInput } }, async (request, reply) => {
    const userId = actor(request); const body = request.body; const mode = body.featuredMediaMode ?? FeaturedMediaMode.SHARED;
    try {
      await validateAuthor(body.authorId, userId); await validateCoAuthors(body.coAuthorIds, userId, body.authorId); await validateCategories(body.categoryIds); await validateFeaturedMedia(mode, body.featuredMediaSharedId, body.featuredMediaEnId, body.featuredMediaBnId);
      const article = await prisma.$transaction(async (tx) => {
        const created = await tx.article.create({ data: { creatorUserId: userId, status: ArticleStatus.DRAFT, authorId: body.authorId ?? null, featuredMediaMode: mode, featuredMediaSharedId: mode === FeaturedMediaMode.SHARED ? body.featuredMediaSharedId ?? null : null, featuredMediaEnId: mode === FeaturedMediaMode.LANGUAGE_SPECIFIC ? body.featuredMediaEnId ?? null : null, featuredMediaBnId: mode === FeaturedMediaMode.LANGUAGE_SPECIFIC ? body.featuredMediaBnId ?? null : null, ...(body.coAuthorIds?.length ? { coAuthors: { createMany: { data: body.coAuthorIds.map((authorId, displayOrder) => ({ authorId, displayOrder })) } } } : {}), ...(body.categoryIds?.length ? { categories: { createMany: { data: body.categoryIds.map((categoryId) => ({ categoryId })) } } } : {}) } });
        for (const language of ["en", "bn"] as const) { const value = body.translations?.[language]; if (nonemptyTranslation(value)) await tx.articleTranslation.create({ data: { articleId: created.id, languageCode: language, title: value?.title ?? null, summary: value?.summary ?? null, body: value?.body ?? null, seoTitle: value?.seoTitle ?? null, seoDescription: value?.seoDescription ?? null, slug: value?.slug?.trim() || slugify(value?.title ?? "", language, created.id) } }); }
        await tx.articleEditor.create({ data: { articleId: created.id, userId } });
        await audit("article.created", userId, "article", created.id, {}, tx);
        await eventBus.publish(EventTypes.ArticleCreated, { articleId: created.id }, userId, tx);
        await audit("article.draft_saved", userId, "article", created.id, { initialDraft: true }, tx);
        await eventBus.publish(EventTypes.ArticleDraftSaved, { articleId: created.id, initialDraft: true }, userId, tx);
        const createdLanguages = (["en", "bn"] as const).filter((language) => nonemptyTranslation(body.translations?.[language]));
        if (createdLanguages.length) { await audit("article.translation_updated", userId, "article", created.id, { languages: createdLanguages, initialDraft: true }, tx); await eventBus.publish(EventTypes.ArticleTranslationUpdated, { articleId: created.id, languages: createdLanguages }, userId, tx); }
        if (body.authorId) { await audit("article.author_changed", userId, "article", created.id, { previousAuthorId: null, authorId: body.authorId }, tx); await eventBus.publish(EventTypes.ArticleAuthorChanged, { articleId: created.id, previousAuthorId: null, authorId: body.authorId }, userId, tx); }
        if (body.categoryIds?.length) { await audit("article.categories_changed", userId, "article", created.id, { categoryIds: body.categoryIds }, tx); await eventBus.publish(EventTypes.ArticleCategoriesChanged, { articleId: created.id, categoryIds: body.categoryIds }, userId, tx); }
        const featuredAtCreate = { mode, shared: body.featuredMediaSharedId ?? null, en: body.featuredMediaEnId ?? null, bn: body.featuredMediaBnId ?? null };
        if (featuredAtCreate.shared || featuredAtCreate.en || featuredAtCreate.bn) { await audit("article.featured_media_changed", userId, "article", created.id, featuredAtCreate, tx); await eventBus.publish(EventTypes.ArticleFeaturedMediaChanged, { articleId: created.id, ...featuredAtCreate }, userId, tx); }
        return tx.article.findUniqueOrThrow({ where: { id: created.id }, include: articleInclude });
      });
      return reply.code(201).send(output(article));
    } catch (error) { if (uniqueError(error)) return reply.code(409).send({ message: "A translation with that language and slug already exists" }); if (error instanceof Error && !error.constructor.name.startsWith("PrismaClient")) return reply.code(400).send({ message: error.message }); throw error; }
  });
  app.get("/articles/:id", { preHandler: requirePermission("article.view"), schema: { params: z.object({ id: uuid }) } }, async (request, reply) => {
    const article = await prisma.article.findFirst({ where: { id: request.params.id, deletedAt: null }, include: articleInclude });
    if (!article) return reply.code(404).send({ message: "Article not found" });
    return output(article);
  });
  app.get("/articles/:id/timeline", { preHandler: requirePermission("article.view"), schema: { params: z.object({ id: uuid }) } }, async (request, reply) => {
    const article = await prisma.article.findFirst({ where: { id: request.params.id, deletedAt: null }, select: { id: true } });
    if (!article) return reply.code(404).send({ message: "Article not found" });
    return prisma.auditLog.findMany({ where: { entityType: "article", entityId: article.id }, select: { id: true, action: true, metadata: true, createdAt: true, user: { select: { id: true, username: true } } }, orderBy: { createdAt: "desc" }, take: 200 });
  });
  app.post("/articles/:id/submit", { preHandler: requirePermission("article.submit"), schema: { params: z.object({ id: uuid }) } }, async (request, reply) => {
    const userId = actor(request); const article = await prisma.article.findFirst({ where: { id: request.params.id, deletedAt: null }, include: articleInclude });
    if (!article) return reply.code(404).send({ message: "Article not found" });
    if (article.status !== ArticleStatus.DRAFT) return reply.code(409).send({ message: "Only drafts can be submitted" });
    if (!article.editors.some(({ user }) => user.id === userId)) return reply.code(403).send({ message: "Only the creator or an editor can submit this article" });
    const readiness = output(article).readiness;
    if (!readiness.ready) return reply.code(400).send({ message: "Article is not ready for review", errors: Object.entries(readiness.checks).filter(([, ready]) => !ready).map(([field]) => ({ field, message: `${field} is required` })) });
    const result = await prisma.$transaction(async (tx) => {
      const changed = await tx.article.updateMany({ where: { id: article.id, status: ArticleStatus.DRAFT }, data: { status: ArticleStatus.SUBMITTED, rejectionReason: null, scheduledAt: null, scheduledByUserId: null, publishedAt: null, publisherUserId: null } });
      if (changed.count) await workflowAudit("article.submitted", EventTypes.ArticleSubmitted, userId, article.id, { from: article.status, to: ArticleStatus.SUBMITTED }, await reviewerRecipients(), tx);
      return changed;
    });
    if (!result.count) return reply.code(409).send({ message: "Article status changed; reload and try again" });
    return output(await prisma.article.findUniqueOrThrow({ where: { id: article.id }, include: articleInclude }));
  });
  app.post("/articles/:id/approve", { preHandler: requirePermission("article.approve"), schema: { params: z.object({ id: uuid }) } }, async (request, reply) => {
    const userId = actor(request); const article = await prisma.article.findFirst({ where: { id: request.params.id, deletedAt: null }, select: { id: true, status: true, creatorUserId: true } });
    if (!article) return reply.code(404).send({ message: "Article not found" });
    if (article.status !== ArticleStatus.SUBMITTED) return reply.code(409).send({ message: "Only submitted articles can be approved" });
    const userIds = [...new Set([article.creatorUserId, ...await articleRecipients(article.id)])];
    const result = await prisma.$transaction(async (tx) => {
      const changed = await tx.article.updateMany({ where: { id: article.id, status: ArticleStatus.SUBMITTED }, data: { status: ArticleStatus.APPROVED, rejectionReason: null } });
      if (changed.count) await workflowAudit("article.approved", EventTypes.ArticleApproved, userId, article.id, { from: article.status, to: ArticleStatus.APPROVED }, userIds, tx);
      return changed;
    });
    if (!result.count) return reply.code(409).send({ message: "Article status changed; reload and try again" });
    return output(await prisma.article.findUniqueOrThrow({ where: { id: article.id }, include: articleInclude }));
  });
  app.post("/articles/:id/reject", { preHandler: requirePermission("article.approve"), schema: { params: z.object({ id: uuid }), body: z.object({ reason: z.string().trim().min(1).max(5000) }).strict() } }, async (request, reply) => {
    const userId = actor(request); const article = await prisma.article.findFirst({ where: { id: request.params.id, deletedAt: null }, select: { id: true, status: true, creatorUserId: true } });
    if (!article) return reply.code(404).send({ message: "Article not found" });
    if (article.status !== ArticleStatus.SUBMITTED) return reply.code(409).send({ message: "Only submitted articles can be rejected" });
    const userIds = [...new Set([article.creatorUserId, ...await articleRecipients(article.id)])];
    const result = await prisma.$transaction(async (tx) => {
      const changed = await tx.article.updateMany({ where: { id: article.id, status: ArticleStatus.SUBMITTED }, data: { status: ArticleStatus.DRAFT, rejectionReason: request.body.reason, scheduledAt: null, scheduledByUserId: null, publishedAt: null, publisherUserId: null } });
      if (changed.count) await workflowAudit("article.rejected", EventTypes.ArticleRejected, userId, article.id, { from: article.status, to: ArticleStatus.DRAFT, reason: request.body.reason }, userIds, tx);
      return changed;
    });
    if (!result.count) return reply.code(409).send({ message: "Article status changed; reload and try again" });
    return output(await prisma.article.findUniqueOrThrow({ where: { id: article.id }, include: articleInclude }));
  });
  // Empty Fastify request bodies are represented as null by the current
  // type-provider integration. Treat that representation the same as the
  // omitted optional scheduling object; callers still send {} explicitly.
  app.post("/articles/:id/publish", { preHandler: requirePermission("article.publish"), schema: { params: z.object({ id: uuid }), body: z.object({ scheduledAt: z.string().datetime().optional() }).strict().nullish() } }, async (request, reply) => {
    const userId = actor(request); const article = await prisma.article.findFirst({ where: { id: request.params.id, deletedAt: null }, select: { id: true, status: true, creatorUserId: true } });
    if (!article) return reply.code(404).send({ message: "Article not found" });
    if (article.status !== ArticleStatus.APPROVED) return reply.code(409).send({ message: "Only approved articles can be published or scheduled" });
    const scheduledAt = request.body?.scheduledAt ? new Date(request.body.scheduledAt) : null;
    if (scheduledAt && scheduledAt <= new Date()) return reply.code(400).send({ message: "Scheduled publication must be in the future", errors: [{ field: "scheduledAt", message: "Choose a future date and time" }] });
    const scheduled = Boolean(scheduledAt); const now = new Date();
    const userIds = [...new Set([article.creatorUserId, ...await articleRecipients(article.id)])];
    const action = scheduled ? "article.scheduled" : "article.published"; const event = scheduled ? EventTypes.ArticleScheduled : EventTypes.ArticlePublished;
    const result = await prisma.$transaction(async (tx) => {
      const changed = await tx.article.updateMany({ where: { id: article.id, status: ArticleStatus.APPROVED }, data: { status: scheduled ? ArticleStatus.SCHEDULED : ArticleStatus.PUBLISHED, publisherUserId: scheduled ? null : userId, scheduledByUserId: scheduled ? userId : null, publishedAt: scheduled ? null : now, scheduledAt, rejectionReason: null } });
      if (changed.count) await workflowAudit(action, event, userId, article.id, { from: article.status, to: scheduled ? ArticleStatus.SCHEDULED : ArticleStatus.PUBLISHED, ...(scheduledAt ? { scheduledAt: scheduledAt.toISOString() } : { publishedAt: now.toISOString() }) }, userIds, tx);
      return changed;
    });
    if (!result.count) return reply.code(409).send({ message: "Article status changed; reload and try again" });
    return output(await prisma.article.findUniqueOrThrow({ where: { id: article.id }, include: articleInclude }));
  });
  app.post("/articles/:id/archive", { preHandler: requirePermission("article.publish"), schema: { params: z.object({ id: uuid }) } }, async (request, reply) => {
    const userId = actor(request); const article = await prisma.article.findFirst({ where: { id: request.params.id, deletedAt: null }, select: { id: true, status: true, creatorUserId: true } });
    if (!article) return reply.code(404).send({ message: "Article not found" });
    if (article.status === ArticleStatus.ARCHIVED) return reply.code(409).send({ message: "Article is already archived" });
    const userIds = [...new Set([article.creatorUserId, ...await articleRecipients(article.id)])];
    const result = await prisma.$transaction(async (tx) => {
      const changed = await tx.article.updateMany({ where: { id: article.id, status: article.status }, data: { status: ArticleStatus.ARCHIVED, scheduledAt: null, scheduledByUserId: null } });
      if (changed.count) await workflowAudit("article.archived", EventTypes.ArticleArchived, userId, article.id, { from: article.status, to: ArticleStatus.ARCHIVED }, userIds, tx);
      return changed;
    });
    if (!result.count) return reply.code(409).send({ message: "Article status changed; reload and try again" });
    return output(await prisma.article.findUniqueOrThrow({ where: { id: article.id }, include: articleInclude }));
  });
  app.patch("/articles/:id", { preHandler: requirePermission("article.edit"), schema: { params: z.object({ id: uuid }), body: patchInput } }, async (request, reply) => {
    const articleId = request.params.id; const userId = actor(request); const body = request.body;
    try {
      const current = await prisma.article.findFirst({ where: { id: articleId, deletedAt: null }, include: { translations: true, categories: { select: { categoryId: true } }, coAuthors: { select: { authorId: true } }, author: { select: { id: true } }, editors: { select: { userId: true } } } });
      if (!current) return reply.code(404).send({ message: "Article not found" });
      if (current.status === ArticleStatus.SUBMITTED || current.status === ArticleStatus.ARCHIVED) return reply.code(409).send({ message: "Submitted and archived articles cannot be edited" });
      if (current.status !== ArticleStatus.DRAFT && current.status !== ArticleStatus.APPROVED && current.status !== ArticleStatus.PUBLISHED && current.status !== ArticleStatus.SCHEDULED) return reply.code(409).send({ message: "Article cannot be edited in its current status" });
      if (current.creatorUserId !== userId && !current.editors.some(({ userId: editorId }) => editorId === userId)) return reply.code(403).send({ message: "Only the creator or an editor can modify this article" });
      const nextCategoryIds = body.categoryIds ?? current.categories.map(({ categoryId }) => categoryId);
      const nextMode = body.featuredMediaMode ?? current.featuredMediaMode;
      const nextShared = nextMode === FeaturedMediaMode.SHARED ? (body.featuredMediaSharedId !== undefined ? body.featuredMediaSharedId : current.featuredMediaMode === nextMode ? current.featuredMediaSharedId : null) : null;
      const nextEn = nextMode === FeaturedMediaMode.LANGUAGE_SPECIFIC ? (body.featuredMediaEnId !== undefined ? body.featuredMediaEnId : current.featuredMediaMode === nextMode ? current.featuredMediaEnId : null) : null;
      const nextBn = nextMode === FeaturedMediaMode.LANGUAGE_SPECIFIC ? (body.featuredMediaBnId !== undefined ? body.featuredMediaBnId : current.featuredMediaMode === nextMode ? current.featuredMediaBnId : null) : null;
      const categoriesChanged = body.categoryIds !== undefined && eventDelta(body.categoryIds.slice().sort(), current.categories.map(({ categoryId }) => categoryId).sort());
      const featuredChanged = eventDelta({ mode: current.featuredMediaMode, shared: current.featuredMediaSharedId, en: current.featuredMediaEnId, bn: current.featuredMediaBnId }, { mode: nextMode, shared: nextShared, en: nextEn, bn: nextBn });
      const authorChanged = body.authorId !== undefined && body.authorId !== current.authorId;
      const coAuthorsChanged = body.coAuthorIds !== undefined && eventDelta(body.coAuthorIds.slice().sort(), current.coAuthors.map(({ authorId }) => authorId).sort());
      if (body.authorId !== undefined && body.authorId !== current.authorId) await validateAuthor(body.authorId, userId);
      if (coAuthorsChanged) await validateCoAuthors(body.coAuthorIds, userId, body.authorId !== undefined ? body.authorId : current.authorId);
      if (categoriesChanged) await validateCategories(body.categoryIds);
      if (featuredChanged) await validateFeaturedMedia(nextMode, nextShared, nextEn, nextBn);
      const changedTranslations: string[] = [];
      const translationEntries = body.translations ? Object.entries(body.translations) as ["en" | "bn", z.infer<typeof translationInput> | null | undefined][] : [];
      for (const [language, value] of translationEntries) {
        const previous = current.translations.find((translation) => translation.languageCode === language);
        if (value === null || (value && !nonemptyTranslation(value))) { if (previous) changedTranslations.push(language); continue; }
        if (!value) continue;
        const title = value.title !== undefined ? value.title : previous?.title ?? null;
        const slug = value.slug !== undefined ? value.slug?.trim() || slugify(title ?? "", language, articleId) : previous?.slug ?? slugify(title ?? "", language, articleId);
        const currentValues = previous ? { title: previous.title, summary: previous.summary, body: previous.body, seoTitle: previous.seoTitle, seoDescription: previous.seoDescription, slug: previous.slug } : null;
        const nextValues = { title, summary: value.summary !== undefined ? value.summary : previous?.summary ?? null, body: value.body !== undefined ? value.body : previous?.body ?? null, seoTitle: value.seoTitle !== undefined ? value.seoTitle : previous?.seoTitle ?? null, seoDescription: value.seoDescription !== undefined ? value.seoDescription : previous?.seoDescription ?? null, slug };
        if (eventDelta(currentValues, nextValues)) changedTranslations.push(language);
      }
      const hasContentChanges = changedTranslations.length > 0 || categoriesChanged || featuredChanged || authorChanged || coAuthorsChanged;
      const reviewers = hasContentChanges && current.status !== ArticleStatus.DRAFT ? await reviewerRecipients() : [];
      const updated = await prisma.$transaction(async (tx) => {
        if (categoriesChanged && body.categoryIds) { await tx.articleCategory.deleteMany({ where: { articleId } }); if (body.categoryIds.length) await tx.articleCategory.createMany({ data: body.categoryIds.map((categoryId) => ({ articleId, categoryId })) }); }
        if (coAuthorsChanged && body.coAuthorIds) { await tx.articleAuthor.deleteMany({ where: { articleId } }); if (body.coAuthorIds.length) await tx.articleAuthor.createMany({ data: body.coAuthorIds.map((authorId, displayOrder) => ({ articleId, authorId, displayOrder })) }); }
        for (const [language, value] of translationEntries) {
          const previous = current.translations.find((translation) => translation.languageCode === language);
          if (value === null || (value && !nonemptyTranslation(value))) { if (previous) await tx.articleTranslation.delete({ where: { articleId_languageCode: { articleId, languageCode: language } } }); continue; }
          if (!value) continue;
          const title = value.title !== undefined ? value.title : previous?.title ?? null;
          const data = { title, summary: value.summary !== undefined ? value.summary : previous?.summary ?? null, body: value.body !== undefined ? value.body : previous?.body ?? null, seoTitle: value.seoTitle !== undefined ? value.seoTitle : previous?.seoTitle ?? null, seoDescription: value.seoDescription !== undefined ? value.seoDescription : previous?.seoDescription ?? null, slug: value.slug !== undefined ? value.slug?.trim() || slugify(title ?? "", language, articleId) : previous?.slug ?? slugify(title ?? "", language, articleId) };
          await tx.articleTranslation.upsert({ where: { articleId_languageCode: { articleId, languageCode: language } }, create: { articleId, languageCode: language, ...data }, update: data });
        }
        await tx.articleEditor.upsert({ where: { articleId_userId: { articleId, userId } }, create: { articleId, userId }, update: { lastEditedAt: new Date() } });
        const needsReview = hasContentChanges && current.status !== ArticleStatus.DRAFT;
        const updated = await tx.article.update({ where: { id: articleId }, data: { ...(body.authorId !== undefined ? { authorId: body.authorId } : {}), featuredMediaMode: nextMode, featuredMediaSharedId: nextShared, featuredMediaEnId: nextEn, featuredMediaBnId: nextBn, ...(needsReview ? { status: ArticleStatus.SUBMITTED, publisherUserId: null, scheduledByUserId: null, publishedAt: null, scheduledAt: null, rejectionReason: null } : {}) }, include: articleInclude });
        await audit("article.updated", userId, "article", articleId, { changedFields: Object.keys(body) }, tx);
        await eventBus.publish(EventTypes.ArticleUpdated, { articleId, changedFields: Object.keys(body) }, userId, tx);
        if (updated.status === ArticleStatus.DRAFT) { await audit("article.draft_saved", userId, "article", articleId, { autoSave: true }, tx); await eventBus.publish(EventTypes.ArticleDraftSaved, { articleId }, userId, tx); }
        else if (current.status !== updated.status) await workflowAudit("article.submitted", EventTypes.ArticleSubmitted, userId, articleId, { from: current.status, to: updated.status, modifiedAfterReview: true }, reviewers, tx);
        if (changedTranslations.length) { await audit("article.translation_updated", userId, "article", articleId, { languages: changedTranslations }, tx); await eventBus.publish(EventTypes.ArticleTranslationUpdated, { articleId, languages: changedTranslations }, userId, tx); }
        if (authorChanged) { await audit("article.author_changed", userId, "article", articleId, { previousAuthorId: current.authorId, authorId: body.authorId }, tx); await eventBus.publish(EventTypes.ArticleAuthorChanged, { articleId, previousAuthorId: current.authorId, authorId: body.authorId }, userId, tx); }
        if (categoriesChanged && body.categoryIds) { await audit("article.categories_changed", userId, "article", articleId, { categoryIds: body.categoryIds }, tx); await eventBus.publish(EventTypes.ArticleCategoriesChanged, { articleId, categoryIds: body.categoryIds }, userId, tx); }
        if (featuredChanged) {
          const nextFeatured = { mode: updated.featuredMediaMode, shared: updated.featuredMediaSharedId, en: updated.featuredMediaEnId, bn: updated.featuredMediaBnId };
          if (eventDelta({ mode: current.featuredMediaMode, shared: current.featuredMediaSharedId, en: current.featuredMediaEnId, bn: current.featuredMediaBnId }, nextFeatured)) { await audit("article.featured_media_changed", userId, "article", articleId, nextFeatured, tx); await eventBus.publish(EventTypes.ArticleFeaturedMediaChanged, { articleId, ...nextFeatured }, userId, tx); }
        }
        return updated;
      });
      return output(updated);
    } catch (error) { if (uniqueError(error)) return reply.code(409).send({ message: "A translation with that language and slug already exists" }); if (error instanceof Error && !error.constructor.name.startsWith("PrismaClient")) return reply.code(400).send({ message: error.message }); throw error; }
  });
  app.delete("/articles/:id", { preHandler: requirePermission("article.delete"), schema: { params: z.object({ id: uuid }) } }, async (request, reply) => {
    const userId = actor(request); const article = await prisma.article.findFirst({ where: { id: request.params.id, deletedAt: null }, select: { id: true, status: true } });
    if (!article) return reply.code(404).send({ message: "Article not found" });
    if (article.status !== ArticleStatus.DRAFT) return reply.code(409).send({ message: "Only draft articles can be deleted in this phase" });
    await prisma.$transaction(async (tx) => {
      await tx.article.update({ where: { id: article.id }, data: { deletedAt: new Date(), status: ArticleStatus.ARCHIVED } });
      await audit("article.deleted", userId, "article", article.id, { softDeleted: true }, tx);
      await audit("article.status_changed", userId, "article", article.id, { from: article.status, to: ArticleStatus.ARCHIVED }, tx);
      await eventBus.publish(EventTypes.ArticleDeleted, { articleId: article.id }, userId, tx);
    });
    return reply.code(204).send();
  });
};

export default routes;
