import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { prisma } from "../db/prisma.js";
import { authenticate } from "../middleware/authenticate.js";
import { requirePermission } from "../middleware/require-permission.js";
import { audit } from "../services/auth.service.js";
import { defaultSettings, getSettings, saveSettings, settingsSchema } from "../services/settings.service.js";
import { ensureNotificationTemplates } from "../services/notification.service.js";
import { eventBus, EventTypes } from "../events/event-bus.js";

const routes: FastifyPluginAsyncZod = async (app) => {
  app.get("/public/settings", async (_request, reply) => {
    const settings = await getSettings();
    if (!settings.api.publicApiEnabled) return reply.code(503).send({ message: "Public API is disabled" });
    reply.header("cache-control", "public, max-age=60, stale-while-revalidate=300");
    return { general: settings.general, branding: settings.branding, localization: settings.localization, seo: settings.seo };
  });
  app.get("/settings", { preHandler: requirePermission("settings.view") }, async () => getSettings());
  app.patch("/settings", { preHandler: requirePermission("settings.manage"), schema: { body: settingsSchema.partial() } }, async (request) => {
    const actorId = (request.user as { sub: string }).sub;
    const current = await getSettings();
    const merged = { ...current, ...request.body };
    const saved = await saveSettings(merged, actorId);
    const changedSections = Object.keys(request.body);
    await eventBus.publish(EventTypes.SettingsUpdated, { changedSections }, actorId);
    return saved;
  });
  app.get("/notification-templates", { preHandler: requirePermission("settings.view") }, async () => {
    await ensureNotificationTemplates();
    return prisma.notificationTemplate.findMany({ orderBy: { type: "asc" } });
  });
  app.patch("/notification-templates/:id", { preHandler: requirePermission("settings.manage"), schema: { params: z.object({ id: z.string().uuid() }), body: z.object({ titleEn: z.string().min(1).max(300).optional(), bodyEn: z.string().min(1).max(10000).optional(), titleBn: z.string().min(1).max(300).optional(), bodyBn: z.string().min(1).max(10000).optional(), channels: z.array(z.enum(["IN_APP", "EMAIL", "PUSH", "SMS", "WEBHOOK"])).min(1).optional(), enabled: z.boolean().optional() }).strict() } }, async (request, reply) => {
    const current = await prisma.notificationTemplate.findUnique({ where: { id: request.params.id } });
    if (!current) return reply.code(404).send({ message: "Notification template not found" });
    if (current.mandatory && (request.body.enabled === false || (request.body.channels && (!request.body.channels.includes("IN_APP") || !request.body.channels.includes("EMAIL"))))) {
      return reply.code(400).send({ message: "Mandatory security templates must remain enabled for In-App and Email delivery" });
    }
    const template = await prisma.notificationTemplate.update({ where: { id: request.params.id }, data: request.body });
    await audit("notification_template.updated", (request.user as { sub: string }).sub, "notification_template", template.id, { changedFields: Object.keys(request.body) });
    return template;
  });
  app.get("/notifications", { preHandler: authenticate, schema: { querystring: z.object({ limit: z.coerce.number().int().min(1).max(100).default(30) }) } }, async (request) => {
    const userId = (request.user as { sub: string }).sub;
    return prisma.notificationRecipient.findMany({ where: { userId, channel: "IN_APP" }, include: { notification: { include: { template: true } } }, orderBy: { notification: { createdAt: "desc" } }, take: request.query.limit });
  });
  app.get("/notification-preferences", { preHandler: authenticate }, async (request) => {
    const userId = (request.user as { sub: string }).sub;
    return prisma.notificationPreference.upsert({ where: { userId }, create: { userId, inApp: defaultSettings.notifications.defaultInAppNotificationsEnabled, email: defaultSettings.notifications.defaultEmailNotificationsEnabled }, update: {} });
  });
  app.patch("/notification-preferences", { preHandler: authenticate, schema: { body: z.object({ inApp: z.boolean().optional(), email: z.boolean().optional(), push: z.boolean().optional(), sms: z.boolean().optional(), webhook: z.boolean().optional(), disabledTypes: z.array(z.string().min(1).max(160)).max(500).optional() }).strict() } }, async (request) => {
    const userId = (request.user as { sub: string }).sub;
    const existing = await prisma.notificationPreference.findUnique({ where: { userId } });
    const data = request.body;
    // Mandatory security notifications cannot be disabled per type or channel.
    const mandatory = (await prisma.notificationTemplate.findMany({ where: { mandatory: true }, select: { type: true } })).map(({ type }) => type);
    const disabledTypes = data.disabledTypes ?? existing?.disabledTypes ?? [];
    const saved = await prisma.notificationPreference.upsert({ where: { userId }, create: { userId, ...data, disabledTypes: disabledTypes.filter((type) => !mandatory.includes(type)) }, update: { ...data, ...(data.disabledTypes ? { disabledTypes: data.disabledTypes.filter((type) => !mandatory.includes(type)) } : {}) } });
    return saved;
  });
};
export default routes;
