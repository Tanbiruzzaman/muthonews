import { statfs } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db/prisma.js";
import { requirePermission } from "../middleware/require-permission.js";
import { audit } from "../services/auth.service.js";
import { clearSettingsCache } from "../services/settings.service.js";
import { eventRetryPolicy, getEventWorkerStatus } from "../events/event-worker.js";

const startOfToday = () => { const now = new Date(); return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())); };
const uploadDirectory = resolve(process.env.MUTHO_MEDIA_STORAGE_PATH ?? fileURLToPath(new URL("../../uploads", import.meta.url)));
const RETRY_BATCH_SIZE = 100;
const numericBytes = (value: bigint | null) => value === null ? null : value.toString();
const statfsBytes = (value: bigint) => value.toString();
const maintenanceInput = z.object({ enabled: z.boolean(), messageEn: z.string().trim().min(1).max(2000), messageBn: z.string().trim().min(1).max(2000), allowAdministrators: z.boolean(), estimatedReturnAt: z.string().datetime().nullable().optional(), storageWarningPercent: z.number().int().min(1).max(100).optional() }).strict();
const routes: FastifyPluginAsyncZod = async (app) => {
  app.get("/system", { preHandler: requirePermission("settings.manage") }, async () => {
    const worker = getEventWorkerStatus();
    const settings = await prisma.systemSettings.findUnique({ where: { id: 1 } }).catch(() => null);
    const today = startOfToday();
    const [database, events, notifications, media, disk, databaseSize, logUsage, localization] = await Promise.all([
      (async () => { const started = Date.now(); try { const [version] = await prisma.$queryRaw<Array<{ version: string }>>(Prisma.sql`SELECT version()`); await prisma.$queryRaw(Prisma.sql`SELECT 1`); return { status: "healthy", version: version?.version ?? null, latencyMs: Date.now() - started }; } catch { return { status: "unavailable", version: null, latencyMs: Date.now() - started }; } })(),
      (async () => { try { const [pending, processing, failed, completedToday] = await Promise.all([prisma.domainEventRecord.count({ where: { status: "PENDING" } }), prisma.domainEventRecord.count({ where: { status: "PROCESSING" } }), prisma.domainEventRecord.count({ where: { status: "FAILED" } }), prisma.domainEventRecord.count({ where: { status: "COMPLETED", processedAt: { gte: today } } })]); return { pending, processing, failed, completedToday, status: "available", error: null }; } catch (error) { return { pending: null, processing: null, failed: null, completedToday: null, status: "unavailable", error: error instanceof Error ? error.message : "Event metrics unavailable" }; } })(),
      (async () => { try { const [pending, failed, deliveredToday] = await Promise.all([prisma.notificationRecipient.count({ where: { deliveredAt: null, error: null } }), prisma.notificationRecipient.count({ where: { error: { not: null } } }), prisma.notificationRecipient.count({ where: { deliveredAt: { gte: today } } })]); return { pending, processing: 0, failed, deliveredToday, status: "available", error: null }; } catch (error) { return { pending: null, processing: null, failed: null, deliveredToday: null, status: "unavailable", error: error instanceof Error ? error.message : "Notification metrics unavailable" }; } })(),
      prisma.media.aggregate({ _sum: { fileSize: true }, _count: { _all: true } }).then((value) => ({ ...value, status: "available", error: null as string | null })).catch((error) => ({ _sum: { fileSize: null }, _count: { _all: 0 }, status: "unavailable", error: error instanceof Error ? error.message : "Media totals unavailable" })),
      statfs(uploadDirectory, { bigint: true }).then((value) => ({ value, status: "available", error: null as string | null })).catch((error) => ({ value: null, status: "unavailable", error: error instanceof Error ? error.message : "Filesystem metrics unavailable" })),
      prisma.$queryRaw<Array<{ bytes: bigint }>>(Prisma.sql`SELECT pg_database_size(current_database()) AS bytes`).then((rows) => ({ value: rows[0]?.bytes ?? null, status: "available", error: null as string | null })).catch((error) => ({ value: null, status: "unavailable", error: error instanceof Error ? error.message : "Database size unavailable" })),
      prisma.$queryRaw<Array<{ bytes: bigint }>>(Prisma.sql`SELECT pg_total_relation_size('audit_logs') AS bytes`).then((rows) => ({ value: rows[0]?.bytes ?? null, status: "available", error: null as string | null })).catch((error) => ({ value: null, status: "unavailable", error: error instanceof Error ? error.message : "Log size unavailable" })),
      prisma.localizationSettings.findUnique({ where: { id: 1 }, select: { timezone: true } }).catch(() => null),
    ]);
    const databaseStatus = database.status;
    const diskTotal = disk.value ? disk.value.blocks * disk.value.bsize : null; const diskFree = disk.value ? disk.value.bavail * disk.value.bsize : null;
    const mediaBytes = media._sum.fileSize; const usagePercent = diskTotal ? Number((diskTotal - (diskFree ?? 0n)) * 100n / diskTotal) : null;
    const warningThreshold = settings?.storageWarningPercent ?? 80;
    const appVersion = process.env.APP_VERSION ?? process.env.npm_package_version ?? "0.0.0";
    const dbVersion = database.version?.match(/PostgreSQL ([^ ]+)/)?.[1] ?? database.version;
    const notificationStatus = notifications.status === "unavailable" ? "unavailable" : (notifications.failed ?? 0) > 0 ? "degraded" : "healthy";
    const warningLevel = usagePercent === null ? "normal" : usagePercent >= 90 ? "critical" : usagePercent >= warningThreshold ? "warning" : "normal";
    return {
      health: { database: { status: databaseStatus, version: dbVersion, latencyMs: database.latencyMs }, api: { status: "healthy", uptimeSeconds: Math.floor(process.uptime()) }, eventWorker: { status: worker.status, startedAt: worker.startedAt, lastTickAt: worker.lastTickAt }, scheduler: { status: worker.status, lastTickAt: worker.lastTickAt }, notifications: { status: notificationStatus } },
      environment: { applicationVersion: appVersion, build: process.env.BUILD_ID ?? process.env.GIT_COMMIT ?? "unknown", nodeVersion: process.version, prismaVersion: Prisma.prismaVersion.client, environment: process.env.NODE_ENV ?? "development", timezone: localization?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone, serverTime: new Date().toISOString() },
      storage: { recordedMedia: { status: media.status, mediaBytes: numericBytes(mediaBytes), mediaFiles: media.status === "available" ? media._count._all : null, error: media.error }, filesystem: { path: uploadDirectory, status: disk.status, availableBytes: diskFree === null ? null : statfsBytes(diskFree), totalBytes: diskTotal === null ? null : statfsBytes(diskTotal), usedPercent: usagePercent, error: disk.error }, database: { status: databaseSize.status, bytes: numericBytes(databaseSize.value), error: databaseSize.error }, logs: { status: logUsage.status, bytes: numericBytes(logUsage.value), error: logUsage.error }, warningThresholdPercent: warningThreshold, warningLevel, warning: usagePercent === null ? false : warningLevel !== "normal" },
      events: { ...events, retryPolicy: eventRetryPolicy }, notifications: notifications,
      maintenance: { enabled: settings?.maintenanceEnabled ?? false, messageEn: settings?.maintenanceMessageEn ?? "We’ll be back soon.", messageBn: settings?.maintenanceMessageBn ?? "আমরা শীঘ্রই ফিরে আসব।", allowAdministrators: settings?.allowAdministrators ?? true, estimatedReturnAt: settings?.estimatedReturnAt?.toISOString() ?? null },
    };
  });

  app.post("/system/cache/clear", { preHandler: requirePermission("settings.manage") }, async (request) => {
    clearSettingsCache();
    const actorId = (request.user as { sub: string }).sub;
    await audit("system.cache.cleared", actorId, "system");
    return { cleared: true };
  });

  app.post("/system/events/retry", { preHandler: requirePermission("settings.manage") }, async (request) => {
    const failed = await prisma.domainEventRecord.findMany({ where: { status: "FAILED", consumers: { some: { status: "FAILED" } } }, select: { id: true }, orderBy: { createdAt: "asc" }, take: RETRY_BATCH_SIZE });
    const ids = failed.map(({ id }) => id);
    let retried = 0;
    if (ids.length) {
      await prisma.eventConsumerReceipt.updateMany({ where: { eventId: { in: ids }, status: "FAILED" }, data: { status: "PENDING", attemptCount: 0, nextAttemptAt: null, lockedAt: null, processedAt: null, lastError: null } });
      retried = (await prisma.domainEventRecord.updateMany({ where: { id: { in: ids }, status: "FAILED" }, data: { status: "PENDING", attemptCount: 0, nextAttemptAt: new Date(), lockedAt: null, processedAt: null, lastError: null } })).count;
    }
    const remainingFailed = await prisma.domainEventRecord.count({ where: { status: "FAILED" } });
    const actorId = (request.user as { sub: string }).sub;
    await audit("system.events.retried", actorId, "system", undefined, { count: retried });
    return { queued: retried, remainingFailed };
  });

  app.post("/system/notifications/retry", { preHandler: requirePermission("settings.manage") }, async (request) => {
    const failed = await prisma.notificationRecipient.findMany({ where: { error: { not: null }, deliveredAt: null }, select: { notificationId: true, userId: true, channel: true }, orderBy: [{ notificationId: "asc" }, { userId: "asc" }], take: RETRY_BATCH_SIZE });
    const result = failed.length ? await prisma.notificationRecipient.updateMany({ where: { OR: failed, error: { not: null }, deliveredAt: null }, data: { error: null } }) : { count: 0 };
    const remainingFailed = await prisma.notificationRecipient.count({ where: { error: { not: null }, deliveredAt: null } });
    const actorId = (request.user as { sub: string }).sub;
    await audit("system.notifications.retried", actorId, "system", undefined, { count: result.count });
    return { queued: result.count, remainingFailed };
  });

  app.post("/system/storage/recalculate", { preHandler: requirePermission("settings.manage") }, async (request) => {
    const [media, disk] = await Promise.all([prisma.media.aggregate({ _sum: { fileSize: true }, _count: { _all: true } }), statfs(uploadDirectory, { bigint: true }).catch(() => null)]);
    const result = { recordedMediaBytes: (media._sum.fileSize ?? 0n).toString(), mediaFiles: media._count._all, filesystemPath: uploadDirectory, totalFilesystemBytes: disk ? (disk.blocks * disk.bsize).toString() : null, availableFilesystemBytes: disk ? (disk.bavail * disk.bsize).toString() : null, filesystemStatus: disk ? "available" : "unavailable" };
    const actorId = (request.user as { sub: string }).sub;
    await audit("system.storage.recalculated", actorId, "system", undefined, result);
    return result;
  });

  app.patch("/system/maintenance", { preHandler: requirePermission("settings.manage"), schema: { body: maintenanceInput } }, async (request) => {
    const body = request.body;
    const data = { maintenanceEnabled: body.enabled, maintenanceMessageEn: body.messageEn, maintenanceMessageBn: body.messageBn, allowAdministrators: body.allowAdministrators, estimatedReturnAt: body.estimatedReturnAt ? new Date(body.estimatedReturnAt) : null, ...(body.storageWarningPercent === undefined ? {} : { storageWarningPercent: body.storageWarningPercent }) };
    const current = await prisma.systemSettings.findUnique({ where: { id: 1 } });
    const saved = await prisma.systemSettings.upsert({ where: { id: 1 }, create: { id: 1, ...data }, update: data });
    const actorId = (request.user as { sub: string }).sub;
    await audit(`system.maintenance.${saved.maintenanceEnabled ? "enabled" : "disabled"}`, actorId, "system", undefined, { enabled: saved.maintenanceEnabled, previousEnabled: current?.maintenanceEnabled ?? false, allowAdministrators: saved.allowAdministrators, estimatedReturnAt: saved.estimatedReturnAt?.toISOString() ?? null });
    return { enabled: saved.maintenanceEnabled, messageEn: saved.maintenanceMessageEn, messageBn: saved.maintenanceMessageBn, allowAdministrators: saved.allowAdministrators, estimatedReturnAt: saved.estimatedReturnAt?.toISOString() ?? null, storageWarningPercent: saved.storageWarningPercent };
  });
};
export default routes;
