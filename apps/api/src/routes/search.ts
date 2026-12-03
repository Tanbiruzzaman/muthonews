import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db/prisma.js";
import { authenticate } from "../middleware/authenticate.js";
import { userHasPermission } from "../middleware/require-permission.js";

const resourceTypes = ["articles", "pages", "categories", "authors", "media", "users", "menus", "homepage"] as const;
const querySchema = z.object({ q: z.string().trim().min(1).max(160), types: z.string().optional(), limit: z.coerce.number().int().min(1).max(50).default(10), page: z.coerce.number().int().min(1).default(1) });
const routes: FastifyPluginAsyncZod = async (app) => {
  app.get("/search", { schema: { querystring: querySchema } }, async (request, reply) => {
    try { await authenticate(request, reply); } catch { return reply.code(401).send({ message: "Authentication required" }); }
    const userId = (request.user as { sub?: string }).sub;
    if (!userId) return reply.code(401).send({ message: "Authentication required" });
    const { q, limit, page } = request.query;
    const requested = request.query.types?.split(",").map((type) => type.trim()).filter((type): type is typeof resourceTypes[number] => (resourceTypes as readonly string[]).includes(type));
    const selected = request.query.types === undefined ? [...resourceTypes] : resourceTypes.filter((type) => requested?.includes(type));
    const permissionFor: Record<typeof resourceTypes[number], string> = { articles: "article.view", pages: "settings.view", categories: "category.view", authors: "author.view", media: "media.view", users: "user.view", menus: "settings.view", homepage: "settings.view" };
    const access = new Set((await Promise.all(selected.map(async (type) => (await userHasPermission(userId, permissionFor[type])) ? type : null))).filter((type): type is typeof resourceTypes[number] => type !== null));
    const whereArticle: Prisma.ArticleWhereInput = { deletedAt: null, translations: { some: { OR: [{ title: { contains: q, mode: "insensitive" } }, { summary: { contains: q, mode: "insensitive" } }, { slug: { contains: q, mode: "insensitive" } }] } } };
    const whereCategory: Prisma.CategoryWhereInput = { OR: [{ slug: { contains: q, mode: "insensitive" } }, { translations: { some: { name: { contains: q, mode: "insensitive" } } } }] };
    const whereMedia: Prisma.MediaWhereInput = { OR: [
      { originalFilename: { contains: q, mode: "insensitive" } },
      { translations: { some: { OR: [{ altText: { contains: q, mode: "insensitive" } }, { caption: { contains: q, mode: "insensitive" } }] } } },
    ] };
    const tasks: Promise<[number, any[]]>[] = [];
    for (const type of access) {
      if (type === "articles") tasks.push(Promise.all([prisma.article.count({ where: whereArticle }), prisma.article.findMany({ where: whereArticle, select: { id: true, status: true, translations: { select: { title: true, summary: true, slug: true, languageCode: true } } }, orderBy: { updatedAt: "desc" }, skip: (page - 1) * limit, take: limit })]));
      if (type === "pages") { const where: Prisma.PageWhereInput = { OR: [{ slug: { contains: q, mode: "insensitive" } }, { titleEn: { contains: q, mode: "insensitive" } }, { titleBn: { contains: q, mode: "insensitive" } }, { contentEn: { contains: q, mode: "insensitive" } }, { contentBn: { contains: q, mode: "insensitive" } }] }; tasks.push(Promise.all([prisma.page.count({ where }), prisma.page.findMany({ where, select: { id: true, slug: true, titleEn: true, titleBn: true, status: true, updatedAt: true }, orderBy: { updatedAt: "desc" }, skip: (page - 1) * limit, take: limit })])); }
      if (type === "categories") tasks.push(Promise.all([prisma.category.count({ where: whereCategory }), prisma.category.findMany({ where: whereCategory, select: { id: true, slug: true, translations: { select: { name: true, languageCode: true } } }, orderBy: { slug: "asc" }, skip: (page - 1) * limit, take: limit })]));
      if (type === "authors") tasks.push(Promise.all([prisma.author.count({ where: { OR: [{ englishName: { contains: q, mode: "insensitive" } }, { bengaliName: { contains: q, mode: "insensitive" } }, { slug: { contains: q, mode: "insensitive" } }] } }), prisma.author.findMany({ where: { OR: [{ englishName: { contains: q, mode: "insensitive" } }, { bengaliName: { contains: q, mode: "insensitive" } }, { slug: { contains: q, mode: "insensitive" } }] }, select: { id: true, slug: true, englishName: true, bengaliName: true, type: true }, orderBy: { englishName: "asc" }, skip: (page - 1) * limit, take: limit })]));
      if (type === "media") tasks.push(Promise.all([prisma.media.count({ where: whereMedia }), prisma.media.findMany({ where: whereMedia, select: { id: true, originalFilename: true, translations: { select: { altText: true, languageCode: true } } }, orderBy: { createdAt: "desc" }, skip: (page - 1) * limit, take: limit })]));
      if (type === "users") { const userWhere: Prisma.UserWhereInput = { deletedAt: null, OR: [{ username: { contains: q, mode: "insensitive" } }, ...(await userHasPermission(userId, "user.view") ? [{ email: { contains: q, mode: "insensitive" as const } }] : [])] }; tasks.push(Promise.all([prisma.user.count({ where: userWhere }), prisma.user.findMany({ where: userWhere, select: { id: true, username: true, ...(await userHasPermission(userId, "user.view") ? { email: true } : {}) }, orderBy: { username: "asc" }, skip: (page - 1) * limit, take: limit })])); }
      if (type === "menus") tasks.push(Promise.all([prisma.menu.count({ where: { OR: [{ name: { contains: q, mode: "insensitive" } }, { items: { some: { OR: [{ labelEn: { contains: q, mode: "insensitive" } }, { labelBn: { contains: q, mode: "insensitive" } }] } } }] } }), prisma.menu.findMany({ where: { OR: [{ name: { contains: q, mode: "insensitive" } }, { items: { some: { OR: [{ labelEn: { contains: q, mode: "insensitive" } }, { labelBn: { contains: q, mode: "insensitive" } }] } } }] }, select: { id: true, name: true, type: true, items: { where: { OR: [{ labelEn: { contains: q, mode: "insensitive" } }, { labelBn: { contains: q, mode: "insensitive" } }] }, select: { labelEn: true, labelBn: true }, take: 5 } }, orderBy: { name: "asc" }, skip: (page - 1) * limit, take: limit })]));
      if (type === "homepage") tasks.push(Promise.all([prisma.homepageBlock.count({ where: { OR: [{ titleEn: { contains: q, mode: "insensitive" } }, { titleBn: { contains: q, mode: "insensitive" } }] } }), prisma.homepageBlock.findMany({ where: { OR: [{ titleEn: { contains: q, mode: "insensitive" } }, { titleBn: { contains: q, mode: "insensitive" } }] }, select: { id: true, type: true, titleEn: true, titleBn: true }, orderBy: { displayOrder: "asc" }, skip: (page - 1) * limit, take: limit })]));
    }
    const raw = await Promise.all(tasks); let index = 0;
    const results: Record<string, { items: any[]; page: number; limit: number; total: number; pages: number }> = {};
    for (const type of access) { const [total, rows] = raw[index++]!; const items = rows.map((row: any) => ({ ...row, title: type === "articles" ? row.translations?.find((t: any) => t.languageCode === "en")?.title ?? row.translations?.[0]?.title : type === "pages" ? row.titleEn || row.titleBn : type === "categories" ? row.translations?.find((t: any) => t.languageCode === "en")?.name ?? row.translations?.[0]?.name : type === "media" ? row.translations?.find((t: any) => t.languageCode === "en")?.altText ?? row.translations?.[0]?.altText : type === "homepage" ? row.titleEn || row.titleBn : undefined, summary: row.translations?.find((t: any) => t.languageCode === "en")?.summary ?? row.translations?.[0]?.summary, matchedLabels: type === "menus" ? row.items.map((item: any) => item.labelEn || item.labelBn).join(", ") : undefined, href: type === "articles" ? `/articles/${row.id}` : type === "pages" ? `/pages/${row.id}` : type === "categories" ? `/categories/${row.id}` : type === "authors" ? `/authors/${row.id}` : type === "media" ? `/media/${row.id}` : type === "users" ? `/users/${row.id}` : type === "menus" ? "/menus" : "/homepage" })); results[type] = { items, page, limit, total, pages: Math.ceil(total / limit) }; }
    return { query: q, results };
  });
};
export default routes;
