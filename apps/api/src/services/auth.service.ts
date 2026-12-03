import { createHash, randomBytes } from "node:crypto";
import { Prisma, RecordStatus } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import { prisma } from "../db/prisma.js";
import { hashPassword, verifyPassword } from "../utils/password.js";
import { signAccessToken } from "../utils/jwt.js";
import { eventBus, EventTypes } from "../events/event-bus.js";

const refreshLifetime = 30 * 24 * 60 * 60 * 1000;
const digest = (token: string) => createHash("sha256").update(token).digest("hex");

const dummyPasswordHash = "scrypt$9d7a96b8839f6b9e1083c40cfecac07a$66ae408c2d79c330ad46dfad78e1db03651f4e04b19a434841ef949b429a51499be67bf71a41d6b439bfba5f2bee4ea1bb57e5f28bc40c07712fa3ddc64a1ca8";

export async function audit(action: string, userId: string | null, entityType = "auth", entityId?: string, metadata: Record<string, unknown> = {}, tx: Prisma.TransactionClient = prisma) {
  await tx.auditLog.create({ data: { action, userId, entityType, entityId, metadata: metadata as Prisma.InputJsonObject } });
}

export async function userDetails(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, include: { roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } } } });
  if (!user) return null;
  const roles = user.roles.map(({ role }) => role).filter((role) => role.status === RecordStatus.ACTIVE);
  const permissions = [...new Set(roles.flatMap((role) => role.permissions.filter(({ permission }) => permission.status === RecordStatus.ACTIVE).map(({ permission }) => permission.name)))];
  return { id: user.id, username: user.username, email: user.email, status: user.status, roles: roles.map(({ id, name, description }) => ({ id, name, description })), permissions };
}

export async function login(app: FastifyInstance, email: string, password: string, ip = "unknown") {
  const normalizedEmail = email.trim().toLowerCase();
  const api = await prisma.apiSettings.findUnique({ where: { id: 1 }, select: { rateLimitWindowSeconds: true, rateLimitMaxRequests: true } });
  const security = await prisma.securitySettings.findUnique({ where: { id: 1 }, select: { maximumFailedLoginAttempts: true } });
  const windowSeconds = api?.rateLimitWindowSeconds ?? 60;
  const cutoff = new Date(Date.now() - windowSeconds * 1000);
  const ipHash = digest(ip);
  const user = await prisma.user.findUnique({ where: { email: normalizedEmail } });
  // Use the same scrypt work for missing accounts so response timing does not
  // reveal whether an email address exists.
  const passwordMatches = await verifyPassword(password, user?.passwordHash ?? dummyPasswordHash);
  const maxAttempts = security?.maximumFailedLoginAttempts ?? 5;
  const apiLimit = api?.rateLimitMaxRequests ?? 120;
  const result = await prisma.$transaction(async (tx) => {
    const now = new Date();
    // Serialize attempts from one source IP so parallel requests cannot all
    // pass the configured rate limit before their audit rows are visible.
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${'muthonews-login-ip:' + ipHash}, 0))`);
    const ipRecent = await tx.auditLog.count({ where: { action: "auth.login_ip_attempt", entityType: "login_ip", entityId: ipHash, createdAt: { gte: cutoff } } });
    if (ipRecent >= apiLimit) {
      await audit("auth.login_ip_throttled", null, "login_ip", ipHash, { retryAfterSeconds: windowSeconds }, tx);
      return { kind: "rate_limited" as const };
    }
    await audit("auth.login_ip_attempt", null, "login_ip", ipHash, {}, tx);
    let accountLocked = false;
    if (user) {
      await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${'muthonews-login-user:' + user.id}, 0))`);
      const lastSuccess = await tx.auditLog.findFirst({ where: { action: "auth.login_success", entityType: "user", entityId: user.id }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
      const lockSince = new Date(Math.max(cutoff.getTime(), lastSuccess?.createdAt.getTime() ?? 0));
      const failedAttempts = await tx.auditLog.count({ where: { action: "auth.login_failure", entityType: "user", entityId: user.id, createdAt: { gt: lockSince } } });
      const activeLock = await tx.auditLog.findFirst({ where: { action: "auth.account_locked", entityType: "user", entityId: user.id, createdAt: { gt: lockSince } }, orderBy: { createdAt: "desc" }, select: { id: true } });
      accountLocked = Boolean(activeLock) || failedAttempts >= maxAttempts;
      if (accountLocked && !activeLock) await audit("auth.account_locked", user.id, "user", user.id, { maximumFailedLoginAttempts: maxAttempts, unlocksAt: new Date(now.getTime() + windowSeconds * 1000).toISOString() }, tx);
    }
    if (accountLocked && user) {
      await audit("auth.login_locked_attempt", user.id, "user", user.id, {}, tx);
      return { kind: "invalid" as const };
    }
    if (!user || user.status !== RecordStatus.ACTIVE || !passwordMatches) {
      await audit("auth.login_failure", user?.id ?? null, "user", user?.id, { email: normalizedEmail }, tx);
      if (user && !accountLocked) {
        const afterFailure = await tx.auditLog.count({ where: { action: "auth.login_failure", entityType: "user", entityId: user.id, createdAt: { gte: cutoff } } });
        if (afterFailure >= maxAttempts) await audit("auth.account_locked", user.id, "user", user.id, { maximumFailedLoginAttempts: maxAttempts, unlocksAt: new Date(now.getTime() + windowSeconds * 1000).toISOString() }, tx);
      }
      return { kind: "invalid" as const };
    }
    await tx.user.update({ where: { id: user.id }, data: { lastLoginAt: now } });
    const refreshToken = randomBytes(48).toString("base64url");
    await tx.refreshToken.create({ data: { tokenHash: digest(refreshToken), userId: user.id, expiresAt: new Date(now.getTime() + refreshLifetime) } });
    await audit("auth.login_success", user.id, "user", user.id, {}, tx);
    await eventBus.publish(EventTypes.LoginSucceeded, { userId: user.id }, user.id, tx);
    return { kind: "success" as const, refreshToken };
  });
  if (result.kind === "rate_limited") return { rateLimited: true as const, retryAfterSeconds: windowSeconds };
  if (result.kind === "invalid") {
    return null;
  }
  return { accessToken: signAccessToken(app, user!.id), refreshToken: result.refreshToken, user: await userDetails(user!.id) };
}

export async function refresh(app: FastifyInstance, token: string) {
  const hash = digest(token);
  const existing = await prisma.refreshToken.findUnique({ where: { tokenHash: hash }, include: { user: true } });
  if (!existing || existing.revokedAt || existing.expiresAt <= new Date() || existing.user.status !== RecordStatus.ACTIVE) return null;
  const next = randomBytes(48).toString("base64url");
  const now = new Date();
  await prisma.$transaction([
    prisma.refreshToken.update({ where: { id: existing.id }, data: { revokedAt: now } }),
    prisma.refreshToken.create({ data: { tokenHash: digest(next), userId: existing.userId, expiresAt: new Date(now.getTime() + refreshLifetime) } }),
  ]);
  return { accessToken: signAccessToken(app, existing.userId), refreshToken: next, user: await userDetails(existing.userId) };
}

export async function changePassword(userId: string, currentPassword: string, newPassword: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || !(await verifyPassword(currentPassword, user.passwordHash))) return false;
  await prisma.$transaction([
    prisma.user.update({ where: { id: userId }, data: { passwordHash: await hashPassword(newPassword) } }),
    prisma.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } }),
  ]);
  await audit("auth.password_changed", userId, "user", userId);
  await eventBus.publish(EventTypes.PasswordChanged, { userId }, userId);
  return true;
}

export const revokeRefreshToken = (token: string) => prisma.refreshToken.updateMany({ where: { tokenHash: digest(token), revokedAt: null }, data: { revokedAt: new Date() } });
export const revokeAllRefreshTokens = (userId: string) => prisma.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
