import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { ArticleStatus, CategoryStatus, RecordStatus, MediaStatus, MediaType } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db/prisma.js";
import { authenticate } from "../middleware/authenticate.js";
import { userHasPermission } from "../middleware/require-permission.js";

const langQuery = z.object({ lang: z.enum(["en", "bn"]).default("en"), page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(20) });
const slugParams = z.object({ slug: z.string().min(1).max(220) });
const other = (lang: "en" | "bn") => lang === "en" ? "bn" : "en";
const publishedWhere = { status: ArticleStatus.PUBLISHED, deletedAt: null } as const;
const articleInclude = {
  translations: true,
  author: { select: { slug: true, englishName: true, bengaliName: true, englishBio: true, bengaliBio: true, avatar: { select: { publicUrl: true } } } },
  coAuthors: { include: { author: { select: { slug: true, englishName: true, bengaliName: true, englishBio: true, bengaliBio: true, avatar: { select: { publicUrl: true } } } } }, orderBy: { displayOrder: "asc" } },
  categories: { where: { category: { status: CategoryStatus.ACTIVE } }, include: { category: { select: { slug: true, translations: true } } } },
  featuredMediaShared: { where: { status: MediaStatus.ACTIVE, mediaType: MediaType.IMAGE }, select: { publicUrl: true, translations: true, credit: true, width: true, height: true } },
  featuredMediaEn: { where: { status: MediaStatus.ACTIVE, mediaType: MediaType.IMAGE }, select: { publicUrl: true, translations: true, credit: true, width: true, height: true } },
  featuredMediaBn: { where: { status: MediaStatus.ACTIVE, mediaType: MediaType.IMAGE }, select: { publicUrl: true, translations: true, credit: true, width: true, height: true } },
} as const;
function localized(values: Array<{ languageCode: string; [key: string]: any }>, lang: "en" | "bn"): { value: any; fallback: boolean } {
  const requested = values.find((value) => value.languageCode === lang);
  const fallback = requested ? false : Boolean(values.find((value) => value.languageCode === other(lang)));
  return { value: requested ?? values.find((value) => value.languageCode === other(lang)), fallback };
}
function articleOutput(article: any, lang: "en" | "bn") {
  const requested = article.translations.find((item: any) => item.languageCode === lang && item.title?.trim() && item.body?.trim());
  const fallbackTranslation = article.translations.find((item: any) => item.languageCode === other(lang) && item.title?.trim() && item.body?.trim());
  const translation = { value: requested ?? fallbackTranslation, fallback: !requested && Boolean(fallbackTranslation) };
  if (!translation.value || !translation.value.title || !translation.value.body) return null;
  const image = article.featuredMediaMode === "LANGUAGE_SPECIFIC"
    ? (lang === "en" ? article.featuredMediaEn : article.featuredMediaBn) ?? article.featuredMediaShared
    : article.featuredMediaShared;
  const imageTranslation = image?.translations ? localized(image.translations, lang) : undefined;
  const author = article.author ? { slug: article.author.slug, name: lang === "en" ? article.author.englishName : article.author.bengaliName, bio: lang === "en" ? article.author.englishBio : article.author.bengaliBio, avatar: article.author.avatar?.publicUrl ?? null } : null;
  const authors = [
    ...(article.author ? [article.author] : []),
    ...article.coAuthors.map(({ author: coAuthor }: any) => coAuthor),
  ].map((item: any) => ({ slug: item.slug, name: lang === "en" ? item.englishName : item.bengaliName, bio: lang === "en" ? item.englishBio : item.bengaliBio, avatar: item.avatar?.publicUrl ?? null }));
  const alternates = Object.fromEntries(article.translations.filter((item: any) => item.title?.trim() && item.body?.trim()).map((item: any) => [item.languageCode, item.slug]));
  const categories = article.categories.map(({ category }: any) => {
    const name = localized(category.translations, lang);
    return name.value ? { slug: category.slug, name: name.value.name } : null;
  }).filter(Boolean);
  return {
    title: translation.value.title, summary: translation.value.summary, body: translation.value.body,
    slug: translation.value.slug, seoTitle: translation.value.seoTitle, seoDescription: translation.value.seoDescription,
    alternates,
    author, authors, categories,
    featuredImage: image ? { url: image.publicUrl, alt: imageTranslation?.value?.altText ?? "", caption: imageTranslation?.value?.caption ?? null, credit: image.credit, width: image.width, height: image.height } : null,
    publishedAt: article.publishedAt?.toISOString() ?? null,
    lastModified: article.updatedAt.toISOString(),
    language: translation.value.languageCode,
    fallback: translation.fallback ? { requested: lang, served: translation.value.languageCode } : null,
  };
}
// Most public pages are generated from these responses at deploy time. Avoid
// serving cached pre-mutation data to a rebuild worker or browser.
function cache(reply: any) { reply.header("Cache-Control", "no-store"); }

const routes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("preHandler", async (request, reply) => {
    if (!request.url.includes("/public/") || request.url.split("?")[0]?.endsWith("/public/system")) return;
    const maintenance = await prisma.systemSettings.findUnique({ where: { id: 1 }, select: { maintenanceEnabled: true, maintenanceMessageEn: true, maintenanceMessageBn: true, allowAdministrators: true, estimatedReturnAt: true } }).catch(() => null);
    if (!maintenance?.maintenanceEnabled) return;
    if (maintenance.allowAdministrators && request.headers.authorization) {
      try {
        await authenticate(request, reply);
        const userId = (request.user as { sub?: string }).sub;
        if (userId && await userHasPermission(userId, "settings.manage")) return;
      } catch { /* invalid credentials still receive the maintenance response */ }
    }
    const query = request.query as { lang?: string };
    const language = query?.lang === "bn" ? "bn" : "en";
    reply.header("cache-control", "no-store").code(503).send({ maintenance: true, message: language === "bn" ? maintenance.maintenanceMessageBn : maintenance.maintenanceMessageEn, estimatedReturnAt: maintenance.estimatedReturnAt?.toISOString() ?? null });
  });
  app.get("/system", async () => {
    const value = await prisma.systemSettings.findUnique({ where: { id: 1 }, select: { maintenanceEnabled: true, maintenanceMessageEn: true, maintenanceMessageBn: true, estimatedReturnAt: true } }).catch(() => null);
    return { enabled: value?.maintenanceEnabled ?? false, messageEn: value?.maintenanceMessageEn ?? "We’ll be back soon.", messageBn: value?.maintenanceMessageBn ?? "আমরা শীঘ্রই ফিরে আসব।", estimatedReturnAt: value?.estimatedReturnAt?.toISOString() ?? null };
  });
  app.get("/articles", { schema: { querystring: langQuery } }, async (request, reply) => {
    const { lang, page, limit } = request.query;
    const [total, records] = await prisma.$transaction([
      prisma.article.count({ where: publishedWhere }),
      prisma.article.findMany({ where: publishedWhere, include: articleInclude, orderBy: { publishedAt: "desc" }, skip: (page - 1) * limit, take: limit }),
    ]);
    const items = records.map((article) => articleOutput(article, lang)).filter(Boolean);
    cache(reply);
    return { items, page, limit, total, pages: Math.ceil(total / limit), language: lang };
  });
  app.get("/search", { schema: { querystring: z.object({ q: z.string().trim().min(1).max(160), lang: z.enum(["en", "bn"]).default("en"), limit: z.coerce.number().int().min(1).max(50).default(20) }) } }, async (request, reply) => {
    const q = request.query.q;
    const [total, records] = await prisma.$transaction([
      prisma.article.count({ where: { ...publishedWhere, translations: { some: { languageCode: request.query.lang, OR: [{ title: { contains: q, mode: "insensitive" } }, { summary: { contains: q, mode: "insensitive" } }, { body: { contains: q, mode: "insensitive" } }] } } } }),
      prisma.article.findMany({ where: { ...publishedWhere, translations: { some: { languageCode: request.query.lang, OR: [{ title: { contains: q, mode: "insensitive" } }, { summary: { contains: q, mode: "insensitive" } }, { body: { contains: q, mode: "insensitive" } }] } } }, include: articleInclude, orderBy: { publishedAt: "desc" }, take: request.query.limit }),
    ]);
    cache(reply);
    return { items: records.map((article) => articleOutput(article, request.query.lang)).filter(Boolean), total, language: request.query.lang };
  });
  app.get("/articles/:slug", { schema: { params: slugParams, querystring: z.object({ lang: z.enum(["en", "bn"]).default("en") }) } }, async (request, reply) => {
    const article = await prisma.article.findFirst({ where: { ...publishedWhere, translations: { some: { slug: request.params.slug } } }, include: articleInclude });
    if (!article) return reply.code(404).send({ message: "Article not found" });
    const result = articleOutput(article, request.query.lang);
    if (!result) return reply.code(404).send({ message: "Article translation not found" });
    cache(reply);
    return result;
  });
  app.get("/categories", { schema: { querystring: z.object({ lang: z.enum(["en", "bn"]).default("en") }) } }, async (request, reply) => {
    const categories = await prisma.category.findMany({ where: { status: CategoryStatus.ACTIVE }, include: { translations: true }, orderBy: { slug: "asc" } });
    const items = categories.flatMap((category) => { const t = localized(category.translations, request.query.lang); return t.value ? [{ slug: category.slug, name: t.value.name, description: t.value.description, fallback: t.fallback ? { requested: request.query.lang, served: t.value.languageCode } : null }] : []; });
    cache(reply); return { items, language: request.query.lang };
  });
  app.get("/authors", { schema: { querystring: z.object({ lang: z.enum(["en", "bn"]).default("en") }) } }, async (request, reply) => {
    const authors = await prisma.author.findMany({ where: { status: RecordStatus.ACTIVE }, select: { slug: true, englishName: true, bengaliName: true, englishBio: true, bengaliBio: true, avatar: { select: { publicUrl: true } }, _count: { select: { articles: { where: publishedWhere }, coArticles: { where: { article: publishedWhere } } } } }, orderBy: { englishName: "asc" } });
    const items = authors.map((author) => ({ slug: author.slug, name: request.query.lang === "en" ? author.englishName : author.bengaliName, bio: request.query.lang === "en" ? author.englishBio : author.bengaliBio, avatar: author.avatar?.publicUrl ?? null, articleCount: author._count.articles + author._count.coArticles }));
    cache(reply); return { items, language: request.query.lang };
  });
};
export default routes;
