import { prisma } from "../db/prisma.js";

const retentionDays = 30;

async function deleteLogs(where: { createdAt: { lt: Date } } | { id: { in: string[] } }, actorId: string | null, action: string, cutoff?: Date) {
  return prisma.$transaction(async (tx) => {
    const count = await tx.auditLog.count({ where });
    if (!count) return 0;

    await tx.auditLog.create({
      data: {
        userId: actorId,
        action,
        entityType: "audit_log",
        metadata: { deletedCount: count, ...(cutoff ? { cutoff: cutoff.toISOString() } : {}) },
      },
    });
    await tx.$executeRaw`SELECT set_config('muthonews.authorized_audit_delete', 'on', true)`;
    await tx.auditLog.deleteMany({ where });
    return count;
  });
}

export async function permanentlyDeleteOldAuditLogs(actorId: string, cutoff: Date) {
  return deleteLogs({ createdAt: { lt: cutoff } }, actorId, "audit_logs.permanently_deleted", cutoff);
}

export async function permanentlyDeleteAuditLogs(actorId: string, ids: string[]) {
  return deleteLogs({ id: { in: ids } }, actorId, "audit_logs.permanently_deleted");
}

export async function cleanupExpiredAuditLogs(now = new Date()) {
  const cutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000);
  return deleteLogs({ createdAt: { lt: cutoff } }, null, "audit_logs.retention_cleanup", cutoff);
}
