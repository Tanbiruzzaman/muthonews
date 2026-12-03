import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { ArticleStatus, CategoryStatus, MediaStatus, MediaType, Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db/prisma.js";
import { requirePermission } from "../middleware/require-permission.js";
import { eventBus, EventTypes } from "../events/event-bus.js";

const types = ["HERO_STORY", "BREAKING_NEWS", "LATEST_ARTICLES", "CATEGORY_BLOCK", "EDITORS_PICKS"] as const;
const defaults = types.map((type, displayOrder) => ({ type, enabled: true, displayOrder, titleEn: ({ HERO_STORY: "Top Story", BREAKING_NEWS: "Breaking News", LATEST_ARTICLES: "Latest Articles", CATEGORY_BLOCK: "Category", EDITORS_PICKS: "Editor's Picks" } as Record<string, string>)[type], titleBn: "", articleLimit: type === "HERO_STORY" ? 1 : 6, config: type === "HERO_STORY" ? { mode: "automatic", articleIds: [] } : type === "EDITORS_PICKS" ? { articleIds: [] } : type === "CATEGORY_BLOCK" ? { categoryId: null } : {} }));
const input = z.object({ id: z.string().uuid().optional(), type: z.string().min(1).max(80), enabled: z.boolean(), displayOrder: z.number().int().min(0), titleEn: z.string().max(200), titleBn: z.string().max(200), articleLimit: z.number().int().min(1).max(50), config: z.record(z.unknown()).default({}) }).strict();
const include = { translations: true, author: { select: { slug: true, englishName: true, bengaliName: true, englishBio: true, bengaliBio: true, avatar: { select: { publicUrl: true } } } }, coAuthors: { include: { author: { select: { slug: true, englishName: true, bengaliName: true, englishBio: true, bengaliBio: true, avatar: { select: { publicUrl: true } } } } }, orderBy: { displayOrder: "asc" } }, categories: { where: { category: { status: CategoryStatus.ACTIVE } }, include: { category: { select: { slug: true, translations: true } } } }, featuredMediaShared: { where: { status: MediaStatus.ACTIVE, mediaType: MediaType.IMAGE }, select: { publicUrl: true, translations: true, credit: true } }, featuredMediaEn: { where: { status: MediaStatus.ACTIVE, mediaType: MediaType.IMAGE }, select: { publicUrl: true, translations: true, credit: true } }, featuredMediaBn: { where: { status: MediaStatus.ACTIVE, mediaType: MediaType.IMAGE }, select: { publicUrl: true, translations: true, credit: true } } } as const;
const published = { status: ArticleStatus.PUBLISHED, deletedAt: null } as const;
function articleOutput(article: any, lang: "en" | "bn") {
  const t = article.translations.find((x: any) => x.languageCode === lang && x.title && x.body) ?? article.translations.find((x: any) => x.title && x.body);
  if (!t) return null;
  const media = article.featuredMediaMode === "LANGUAGE_SPECIFIC" ? (lang === "en" ? article.featuredMediaEn : article.featuredMediaBn) ?? article.featuredMediaShared : article.featuredMediaShared;
  const m = media?.translations?.find((x: any) => x.languageCode === lang) ?? media?.translations?.[0];
  const authors = [...(article.author ? [article.author] : []), ...article.coAuthors.map(({ author: coAuthor }: any) => coAuthor)].map((item: any) => ({ slug: item.slug, name: lang === "en" ? item.englishName : item.bengaliName }));
  return { id: article.id, title: t.title, summary: t.summary, body: t.body, slug: t.slug, author: authors[0] ?? null, authors, categories: article.categories.map(({ category }: any) => ({ slug: category.slug, name: category.translations.find((x: any) => x.languageCode === lang)?.name ?? category.translations[0]?.name })), featuredImage: media ? { url: media.publicUrl, alt: m?.altText ?? "", caption: m?.caption ?? null, credit: media.credit } : null, publishedAt: article.publishedAt?.toISOString() ?? null };
}
async function blocks() {
  const existing = await prisma.homepageBlock.findMany({ orderBy: [{ displayOrder: "asc" }, { createdAt: "asc" }] });
  if (existing.length) return existing;
  await prisma.homepageBlock.createMany({ data: defaults });
  return prisma.homepageBlock.findMany({ orderBy: { displayOrder: "asc" } });
}
const routes: FastifyPluginAsyncZod = async (app) => {
  app.get("/homepage", { preHandler: requirePermission("settings.view") }, async () => blocks());
  app.patch("/homepage", { preHandler: requirePermission("settings.manage"), schema: { body: z.object({ blocks: z.array(input).max(50) }).strict() } }, async (request) => {
    const actorId = (request.user as { sub: string }).sub;
    const before = await blocks();
    const incoming = request.body.blocks;
    for (const block of incoming) {
      if (block.type === "HERO_STORY" && !["automatic", "manual"].includes(String(block.config.mode ?? "automatic"))) throw new Error("Hero story mode must be automatic or manual");
      const categoryId = block.config.categoryId;
      if (block.type === "CATEGORY_BLOCK" && categoryId && (typeof categoryId !== "string" || !await prisma.category.findFirst({ where: { id: categoryId, status: CategoryStatus.ACTIVE }, select: { id: true } }))) throw new Error("Category block must reference an active category");
      const articleIds = block.config.articleIds;
      if ((block.type === "HERO_STORY" && block.config.mode === "manual" || block.type === "EDITORS_PICKS") && articleIds !== undefined) {
        if (!Array.isArray(articleIds) || articleIds.some((id) => typeof id !== "string")) throw new Error("articleIds must be an array of article IDs");
        const count = await prisma.article.count({ where: { ...published, id: { in: articleIds as string[] } } });
        if (count !== articleIds.length) throw new Error("Selected articles must be published");
      }
    }
    const saved = await prisma.$transaction(async (tx) => {
      const current = await tx.homepageBlock.findMany();
      const ids = new Set(incoming.flatMap((b) => b.id ? [b.id] : []));
      const removed = current.filter((b) => !ids.has(b.id));
      for (const old of removed) { await tx.homepageBlock.delete({ where: { id: old.id } }); }
      const rows = [];
      for (const block of incoming) {
        const { id, ...data } = block;
        const rowData = { ...data, config: data.config as Prisma.InputJsonValue };
        rows.push(id ? await tx.homepageBlock.update({ where: { id }, data: rowData }) : await tx.homepageBlock.create({ data: rowData }));
      }
      return { rows, removed };
    });
    const oldById = new Map(before.map((b) => [b.id, b]));
    for (const old of saved.removed) await eventBus.publish(EventTypes.HomepageBlockDeleted, { blockId: old.id, type: old.type }, actorId);
    for (const block of saved.rows) {
      const old = oldById.get(block.id);
      await eventBus.publish(old ? EventTypes.HomepageBlockUpdated : EventTypes.HomepageBlockCreated, { blockId: block.id, type: block.type, displayOrder: block.displayOrder }, actorId);
    }
    if (JSON.stringify(before.map((b) => [b.id,b.displayOrder])) !== JSON.stringify(saved.rows.map((b) => [b.id,b.displayOrder]))) await eventBus.publish(EventTypes.HomepageBlockReordered, { blockIds: saved.rows.sort((a,b) => a.displayOrder-b.displayOrder).map((b) => b.id) }, actorId);
    await eventBus.publish(EventTypes.HomepageUpdated, { blockCount: saved.rows.length }, actorId);
    return saved.rows.sort((a,b) => a.displayOrder-b.displayOrder);
  });
  app.get("/public/homepage", { schema: { querystring: z.object({ lang: z.enum(["en", "bn"]).default("en") }) } }, async (request, reply) => {
    const configured = (await blocks()).filter((b) => b.enabled).sort((a,b) => a.displayOrder-b.displayOrder);
    const output = [];
    for (const block of configured) {
      const cfg = block.config as Record<string, unknown>;
      if (block.type === "BREAKING_NEWS") {
        const breaking = await prisma.article.findFirst({
          where: { status: ArticleStatus.PUBLISHED, deletedAt: null, publishedAt: { not: null }, breakingEnabled: true, AND: [{ OR: [{ breakingStartAt: null }, { breakingStartAt: { lte: new Date() } }] }, { OR: [{ breakingEndAt: null }, { breakingEndAt: { gte: new Date() } }] }] },
          select: { id: true, breakingPriority: true, breakingTitleEn: true, breakingTitleBn: true, translations: true, featuredMediaShared: { select: { publicUrl: true, translations: true, credit: true } }, featuredMediaEn: { select: { publicUrl: true, translations: true, credit: true } }, featuredMediaBn: { select: { publicUrl: true, translations: true, credit: true } }, featuredMediaMode: true, publishedAt: true, author: { select: { slug: true, englishName: true, bengaliName: true, englishBio: true, bengaliBio: true, avatar: { select: { publicUrl: true } } } }, categories: { include: { category: { select: { slug: true, translations: true } } } } },
          orderBy: [{ breakingPriority: "desc" }, { publishedAt: "desc" }]
        });
        let breakingArticle = breaking ? articleOutput(breaking, request.query.lang) : null;
        if (breakingArticle && breaking) {
          const customTitle = request.query.lang === "en" ? breaking.breakingTitleEn : breaking.breakingTitleBn;
          if (customTitle) breakingArticle = { ...breakingArticle, title: customTitle };
        }
        output.push({ id: block.id, type: block.type, enabled: block.enabled, displayOrder: block.displayOrder, title: request.query.lang === "en" ? block.titleEn : block.titleBn, title_en: block.titleEn, title_bn: block.titleBn, articleLimit: 1, config: cfg, articles: breakingArticle ? [breakingArticle] : [] });
        continue;
      }
      let where: any = published;
      let orderBy: any = { publishedAt: "desc" };
      let take = block.articleLimit;
      if (block.type === "HERO_STORY" && cfg.mode === "manual" && Array.isArray(cfg.articleIds)) { where = { ...published, id: { in: cfg.articleIds } }; orderBy = { publishedAt: "desc" }; }
      if (block.type === "EDITORS_PICKS" && Array.isArray(cfg.articleIds)) { where = { ...published, id: { in: cfg.articleIds } }; take = block.articleLimit; }
      if (block.type === "CATEGORY_BLOCK" && typeof cfg.categoryId === "string") where = { ...published, categories: { some: { categoryId: cfg.categoryId, category: { status: CategoryStatus.ACTIVE } } } };
      const records = await prisma.article.findMany({ where, include, orderBy, take });
      const selectedIds = Array.isArray(cfg.articleIds) ? cfg.articleIds as string[] : [];
      const selected = block.type === "HERO_STORY" && cfg.mode === "manual" && selectedIds.length ? [...records].sort((a,b) => selectedIds.indexOf(a.id)-selectedIds.indexOf(b.id)) : records;
      output.push({ id: block.id, type: block.type, enabled: block.enabled, displayOrder: block.displayOrder, title: request.query.lang === "en" ? block.titleEn : block.titleBn, title_en: block.titleEn, title_bn: block.titleBn, articleLimit: block.articleLimit, config: cfg, articles: selected.map((item) => articleOutput(item, request.query.lang)).filter(Boolean) });
    }
    reply.header("Cache-Control", "public, max-age=60, s-maxage=300, stale-while-revalidate=600");
    return { blocks: output, language: request.query.lang };
  });
};
export default routes;
