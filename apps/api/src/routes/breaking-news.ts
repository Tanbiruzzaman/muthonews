import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { ArticleStatus, Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db/prisma.js";
import { requirePermission } from "../middleware/require-permission.js";
import { audit } from "../services/auth.service.js";
import { eventBus, EventTypes } from "../events/event-bus.js";

const dateInput = z.string().datetime({ offset: true }).nullable();
const patch = z.object({ enabled: z.boolean().optional(), priority: z.number().int().min(0).max(100000).optional(), start: dateInput.optional(), end: dateInput.optional(), titleEn: z.string().trim().max(300).nullable().optional(), titleBn: z.string().trim().max(300).nullable().optional() }).strict().refine((v) => Object.keys(v).length > 0, "Provide at least one Breaking News setting");
const activeWhere = (now: Date) => ({ status: ArticleStatus.PUBLISHED, deletedAt: null, publishedAt: { not: null }, breakingEnabled: true, AND: [{ OR: [{ breakingStartAt: null }, { breakingStartAt: { lte: now } }] }, { OR: [{ breakingEndAt: null }, { breakingEndAt: { gte: now } }] }] });
const select = { id: true, breakingPriority: true, breakingStartAt: true, breakingEndAt: true, breakingTitleEn: true, breakingTitleBn: true, publishedAt: true, translations: { select: { languageCode: true, title: true, slug: true, summary: true } }, featuredMediaShared: { select: { publicUrl: true } } } as const;
function serialize(article: any) { return { id: article.id, priority: article.breakingPriority, start: article.breakingStartAt, end: article.breakingEndAt, titleEn: article.breakingTitleEn, titleBn: article.breakingTitleBn, publishedAt: article.publishedAt, translations: article.translations, featuredImage: article.featuredMediaShared?.publicUrl ?? null }; }
const routes: FastifyPluginAsyncZod = async (app) => {
 app.get("/breaking-news", { preHandler: requirePermission("article.view") }, async () => { const now = new Date(); const items = await prisma.article.findMany({ where: activeWhere(now), select, orderBy: [{ breakingPriority: "desc" }, { publishedAt: "desc" }] }); return items.map(serialize); });
 app.get("/public/breaking-news", { schema: { querystring: z.object({ lang: z.enum(["en", "bn"]).default("en") }) } }, async (request, reply) => { const article = await prisma.article.findFirst({ where: activeWhere(new Date()), select, orderBy: [{ breakingPriority: "desc" }, { publishedAt: "desc" }] }); reply.header("Cache-Control", "public, max-age=20, s-maxage=60, stale-while-revalidate=120"); if (!article) return null; const translation = article.translations.find((t) => t.languageCode === request.query.lang) ?? article.translations[0]; return { id: article.id, title: request.query.lang === "en" ? article.breakingTitleEn || translation?.title : article.breakingTitleBn || translation?.title, bannerTitle: request.query.lang === "en" ? article.breakingTitleEn : article.breakingTitleBn, slug: translation?.slug ?? null, summary: translation?.summary ?? null, priority: article.breakingPriority, publishedAt: article.publishedAt?.toISOString() ?? null, image: article.featuredMediaShared?.publicUrl ?? null }; });
 app.patch("/articles/:id/breaking", { preHandler: requirePermission("article.publish"), schema: { params: z.object({ id: z.string().uuid() }), body: patch } }, async (request, reply) => {
   const old = await prisma.article.findFirst({ where: { id: request.params.id, deletedAt: null }, select: { id: true, status: true, breakingEnabled: true, breakingPriority: true, breakingStartAt: true, breakingEndAt: true, breakingTitleEn: true, breakingTitleBn: true } });
   if (!old) return reply.code(404).send({ message: "Article not found" });
   const input = request.body;
   const enabled = input.enabled ?? old.breakingEnabled;
   if (enabled && old.status !== ArticleStatus.PUBLISHED) return reply.code(409).send({ message: "Only published articles can be marked as Breaking News" });
   const start = input.start !== undefined ? (input.start ? new Date(input.start) : null) : old.breakingStartAt;
   const end = input.end !== undefined ? (input.end ? new Date(input.end) : null) : old.breakingEndAt;
   if (start && end && start > end) return reply.code(400).send({ message: "Breaking News start must be before its end" });
   const next = await prisma.article.update({ where: { id: old.id }, data: { breakingEnabled: enabled, ...(input.priority !== undefined ? { breakingPriority: input.priority } : {}), ...(input.start !== undefined ? { breakingStartAt: start } : {}), ...(input.end !== undefined ? { breakingEndAt: end } : {}), ...(input.titleEn !== undefined ? { breakingTitleEn: input.titleEn } : {}), ...(input.titleBn !== undefined ? { breakingTitleBn: input.titleBn } : {}) }, select: { id: true, breakingEnabled: true, breakingPriority: true, breakingStartAt: true, breakingEndAt: true, breakingTitleEn: true, breakingTitleBn: true, status: true } });
   const actorId = (request.user as { sub: string }).sub;
   const metadata = { before: old, after: next };
   const changed = (key: keyof typeof old) => JSON.stringify(old[key]) !== JSON.stringify(next[key]);
   const actions: string[] = [];
   if (changed("breakingEnabled")) actions.push(next.breakingEnabled ? "article.breaking_enabled" : "article.breaking_disabled");
   if (changed("breakingPriority")) actions.push("article.breaking_priority_changed");
   if (changed("breakingStartAt") || changed("breakingEndAt")) actions.push("article.breaking_schedule_changed");
   if (changed("breakingTitleEn") || changed("breakingTitleBn")) actions.push("article.breaking_banner_title_updated");
   if (actions.length) { for (const action of actions) await audit(action, actorId, "article", old.id, metadata); await eventBus.publish(next.breakingEnabled && !old.breakingEnabled ? EventTypes.ArticleBreakingEnabled : !next.breakingEnabled && old.breakingEnabled ? EventTypes.ArticleBreakingDisabled : EventTypes.ArticleBreakingUpdated, { articleId: old.id, actions, ...metadata }, actorId); }
   return next;
 });
};
export default routes;
