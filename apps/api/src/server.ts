import { buildApp } from "./app.js";
import { env } from "./config/env.js";
import { prisma } from "./db/prisma.js";
import { cleanupExpiredAuditLogs } from "./services/audit-log.service.js";

const app = buildApp();

try {
  await prisma.$connect();
  const runRetentionCleanup = async () => {
    try {
      await cleanupExpiredAuditLogs();
    } catch (error) {
      app.log.error(error, "Audit log retention cleanup failed");
    }
  };
  await runRetentionCleanup();
  const retentionTimer = setInterval(() => void runRetentionCleanup(), 24 * 60 * 60 * 1000);
  retentionTimer.unref();
  await app.listen({ host: env.HOST, port: env.PORT });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
