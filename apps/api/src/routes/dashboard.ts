import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { ArticleStatus, EventProcessingStatus, Prisma } from "@prisma/client";
import { statfs } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { z } from "zod";
import { prisma } from "../db/prisma.js";
import { authenticate } from "../middleware/authenticate.js";
import { userHasPermission } from "../middleware/require-permission.js";
import { getHealth } from "../services/health.service.js";

const sections = ["stats", "queue", "activity", "breaking", "storage", "system"] as const;
type Section = typeof sections[number];
const mediaRoot = resolve(fileURLToPath(new URL("../../uploads", import.meta.url)));
const activeBreaking = (now: Date) => ({ status: ArticleStatus.PUBLISHED, deletedAt: null, publishedAt: { not: null }, breakingEnabled: true, AND: [{ OR: [{ breakingStartAt: null }, { breakingStartAt: { lte: now } }] }, { OR: [{ breakingEndAt: null }, { breakingEndAt: { gte: now } }] }] });
const dateCutoff = () => new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
const title = (translations: Array<{ languageCode: string; title: string | null }>) => translations.find(t => t.languageCode === "en")?.title ?? translations.find(t => t.title)?.title ?? "Untitled article";

const routes: FastifyPluginAsyncZod = async (app) => {
  app.get("/dashboard", { preHandler: authenticate, schema: { querystring: z.object({ section: z.enum(sections).optional() }) } }, async (request, reply) => {
    const userId = (request.user as { sub: string }).sub;
    const permissions = new Set(await Promise.all(["article.view", "user.view", "media.view", "logs.view", "settings.view", "category.view"].map(async p => await userHasPermission(userId, p) ? p : null)).then(values => values.filter((x): x is string => Boolean(x))));
    const has = (p: string) => permissions.has(p);
    const requested = request.query.section;
    const access: Record<Section,string> = { stats:"article.view", queue:"article.view", activity:"logs.view", breaking:"article.view", storage:"media.view", system:"settings.view" };
    if (requested && !has(access[requested])) return reply.code(403).send({ message: `Missing ${access[requested]} permission`, restricted: true });

    async function load(section: Section): Promise<unknown> {
      if (section === "stats") {
        const states = [ArticleStatus.DRAFT, ArticleStatus.SUBMITTED, ArticleStatus.SCHEDULED, ArticleStatus.PUBLISHED, ArticleStatus.ARCHIVED] as const;
        const counts = await Promise.all(states.map(status => prisma.article.count({ where: { status, deletedAt: null } })));
        return { draft:counts[0], submitted:counts[1], scheduled:counts[2], published:counts[3], archived:counts[4] };
      }
      if (section === "queue") {
        const [waiting,rejected,soon] = await Promise.all([
          prisma.article.findMany({ where:{status:ArticleStatus.SUBMITTED,deletedAt:null},select:{id:true,createdAt:true,translations:{select:{languageCode:true,title:true}}},orderBy:{createdAt:"asc"},take:8 }),
          prisma.article.findMany({ where:{status:ArticleStatus.DRAFT,deletedAt:null,rejectionReason:{not:null}},select:{id:true,updatedAt:true,rejectionReason:true,translations:{select:{languageCode:true,title:true}}},orderBy:{updatedAt:"desc"},take:8 }),
          prisma.article.findMany({ where:{status:ArticleStatus.SCHEDULED,deletedAt:null,scheduledAt:{gte:new Date(),lte:dateCutoff()}},select:{id:true,scheduledAt:true,translations:{select:{languageCode:true,title:true}}},orderBy:{scheduledAt:"asc"},take:8 }),
        ]);
        return { waiting:waiting.map(a=>({id:a.id,title:title(a.translations),createdAt:a.createdAt})), rejected:rejected.map(a=>({id:a.id,title:title(a.translations),reason:a.rejectionReason,updatedAt:a.updatedAt})), scheduled:soon.map(a=>({id:a.id,title:title(a.translations),scheduledAt:a.scheduledAt})) };
      }
      if (section === "activity") {
        if (!has("logs.view")) return { items:[] };
        const or: Prisma.AuditLogWhereInput[]=[];
        if(has("article.view"))or.push({entityType:"article"});
        if(has("user.view"))or.push({entityType:"user"});
        if(has("media.view"))or.push({entityType:"media"});
        if(has("category.view"))or.push({entityType:"category"});
        if(has("settings.view"))or.push({entityType:{in:["menu","menu_item","homepage_block","system_settings"]}});
        if(!or.length)return {items:[]};
        const rows=await prisma.auditLog.findMany({where:{hiddenAt:null,OR:or},select:{id:true,action:true,entityType:true,entityId:true,createdAt:true,user:has("user.view")?{select:{username:true}}:false},orderBy:{createdAt:"desc"},take:12});
        return {items:rows.map(row=>({id:row.id,action:row.action,entityType:row.entityType,entityId:row.entityId,createdAt:row.createdAt,actor:row.user?row.user.username:null}))};
      }
      if (section === "breaking") {
        const article=await prisma.article.findFirst({where:activeBreaking(new Date()),select:{id:true,breakingPriority:true,breakingEndAt:true,breakingTitleEn:true,translations:{select:{languageCode:true,title:true,slug:true}}},orderBy:[{breakingPriority:"desc"},{publishedAt:"desc"}]});
        return {article:article?{id:article.id,title:article.breakingTitleEn??title(article.translations),priority:article.breakingPriority,expiresAt:article.breakingEndAt,slug:article.translations.find(t=>t.languageCode==="en")?.slug??null}:null};
      }
      if (section === "storage") {
        const [aggregate,count,disk]=await Promise.all([prisma.media.aggregate({_sum:{fileSize:true}}),prisma.media.count(),statfs(mediaRoot).catch(()=>null)]);
        const used=aggregate._sum.fileSize??0n;const available=disk?BigInt(disk.bavail)*BigInt(disk.bsize):null;
        return {usedBytes:used.toString(),availableBytes:available?.toString()??null,totalBytes:disk?(BigInt(disk.blocks)*BigInt(disk.bsize)).toString():null,mediaCount:count};
      }
      const database=await getHealth();
      if(database.database==="disconnected")return {database:"disconnected",eventWorker:"unknown",scheduler:"unknown",notifications:"unknown"};
      const [failedEvents,oldestPending,overdue,nextScheduled,notificationErrors,notificationSettings]=await Promise.all([
        prisma.domainEventRecord.count({where:{status:EventProcessingStatus.FAILED}}),
        prisma.domainEventRecord.findFirst({where:{status:EventProcessingStatus.PENDING},select:{createdAt:true},orderBy:{createdAt:"asc"}}),
        prisma.article.count({where:{status:ArticleStatus.SCHEDULED,deletedAt:null,scheduledAt:{lt:new Date()}}}),
        prisma.article.findFirst({where:{status:ArticleStatus.SCHEDULED,deletedAt:null,scheduledAt:{gte:new Date()}},select:{scheduledAt:true},orderBy:{scheduledAt:"asc"}}),
        prisma.notificationRecipient.count({where:{error:{not:null},notification:{createdAt:{gte:new Date(Date.now()-24*60*60*1000)}}}}),
        prisma.notificationSettings.findUnique({where:{id:1},select:{defaultEmailNotificationsEnabled:true,defaultInAppNotificationsEnabled:true}}),
      ]);
      const staleQueue=Boolean(oldestPending&&Date.now()-oldestPending.createdAt.getTime()>5*60*1000);
      return {database:database.database,eventWorker:failedEvents?"degraded":staleQueue?"backlogged":"healthy",eventQueue:{failed:failedEvents,oldestPendingAt:oldestPending?.createdAt??null},scheduler:overdue?"delayed":"healthy",scheduled:{overdue,nextAt:nextScheduled?.scheduledAt??null},notifications:notificationErrors?"degraded":notificationSettings?"healthy":"not_configured",notificationErrors24h:notificationErrors};
    }
    if (requested) return load(requested);
    const result:Partial<Record<Section,unknown>>={};
    for (const section of sections) if(has(access[section])) { try { result[section]=await load(section); } catch { result[section]={unavailable:true}; } }
    return result;
  });
};
export default routes;
