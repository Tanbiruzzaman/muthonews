import { randomBytes } from "node:crypto";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { Prisma, RecordStatus } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db/prisma.js";
import { requirePermission, userHasPermission } from "../middleware/require-permission.js";
import { audit } from "../services/auth.service.js";
import { hashPassword } from "../utils/password.js";
import { eventBus, EventTypes } from "../events/event-bus.js";

const uuid = z.string().uuid();
const actor = (request: { user?: unknown }) => (request.user as { sub: string }).sub;
const userSelect = { id: true, username: true, email: true, status: true, createdAt: true, updatedAt: true, lastLoginAt: true, deletedAt: true } as const;
const userFilter = (id: string) => ({ id, deletedAt: null });
const conflict = (reply: { code: (status: number) => { send: (body: unknown) => unknown } }) => reply.code(409).send({ message: "A user with that username or email already exists" });
type DbClient = typeof prisma | Prisma.TransactionClient;
async function lockUserManagement(tx: Prisma.TransactionClient) {
  await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(7241938021::bigint)`);
}

async function countOtherPermissionManagers(userId: string, db: DbClient = prisma) {
  return db.user.count({ where: {
    id: { not: userId }, status: RecordStatus.ACTIVE, deletedAt: null,
    roles: { some: { role: { status: RecordStatus.ACTIVE, permissions: { some: { permission: { name: "permission.assign", status: RecordStatus.ACTIVE } } } } } },
  } });
}
async function hasPermissionInRoles(roleIds: string[], permissionName: string, db: DbClient = prisma) {
  if (!roleIds.length) return false;
  return Boolean(await db.role.findFirst({ where: {
    id: { in: roleIds }, status: RecordStatus.ACTIVE,
    permissions: { some: { permission: { name: permissionName, status: RecordStatus.ACTIVE } } },
  }, select: { id: true } }));
}
async function isSuperAdmin(userId: string, db: DbClient = prisma) {
  return Boolean(await db.userRole.findFirst({ where: { userId, user: { status: RecordStatus.ACTIVE, deletedAt: null }, role: { name: "Super Admin", status: RecordStatus.ACTIVE } }, select: { roleId: true } }));
}
async function countOtherSuperAdmins(userId: string, db: DbClient = prisma) {
  return db.user.count({ where: {
    id: { not: userId }, status: RecordStatus.ACTIVE, deletedAt: null,
    roles: { some: { role: { name: "Super Admin", status: RecordStatus.ACTIVE } } },
  } });
}
async function userHasPermissionInRoles(userId: string, permissionName: string, db: DbClient = prisma) {
  const assignments = await db.userRole.findMany({ where: { userId, role: { status: RecordStatus.ACTIVE } }, select: { roleId: true } });
  return hasPermissionInRoles(assignments.map(({ roleId }) => roleId), permissionName, db);
}
function isUniqueConstraint(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

const routes: FastifyPluginAsyncZod = async (app) => {
  app.get("/users", { preHandler: requirePermission("user.view"), schema: { querystring: z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(20), q: z.string().trim().max(120).optional(), status: z.nativeEnum(RecordStatus).optional(), roleId: uuid.optional() }) } }, async (request) => {
    const { page, limit, q, status, roleId } = request.query;
    const where: Prisma.UserWhereInput = {
      deletedAt: null,
      ...(status ? { status } : {}),
      ...(roleId ? { roles: { some: { roleId } } } : {}),
      ...(q ? { OR: [{ username: { contains: q, mode: "insensitive" } }, { email: { contains: q, mode: "insensitive" } }] } : {}),
    };
    const [total, items] = await prisma.$transaction([
      prisma.user.count({ where }),
      prisma.user.findMany({ where, select: { ...userSelect, roles: { select: { role: { select: { id: true, name: true } } } } }, orderBy: { createdAt: "desc" }, skip: (page - 1) * limit, take: limit }),
    ]);
    return { items, page, limit, total, pages: Math.ceil(total / limit) };
  });

  app.get("/users/assignable-roles", { preHandler: requirePermission("role.assign") }, async () => prisma.role.findMany({ where: { status: RecordStatus.ACTIVE }, select: { id: true, name: true }, orderBy: { name: "asc" } }));
  app.get("/users/assignable-authors", { preHandler: requirePermission("author.assign") }, async () => prisma.author.findMany({ where: { status: RecordStatus.ACTIVE }, select: { id: true, englishName: true, bengaliName: true }, orderBy: { englishName: "asc" } }));

  app.post("/users", { preHandler: requirePermission("user.create"), schema: { body: z.object({ username: z.string().trim().min(1).max(80), email: z.string().trim().email().max(320), password: z.string().min(12).max(128) }).strict() } }, async (request, reply) => {
    const actorId = actor(request);
    try {
      const user = await prisma.user.create({ data: { username: request.body.username, email: request.body.email.toLowerCase(), passwordHash: await hashPassword(request.body.password) }, select: userSelect });
      await audit("users.created", actorId, "user", user.id);
      await eventBus.publish(EventTypes.UserCreated, { userId: user.id }, actorId);
      return reply.code(201).send(user);
    } catch (error) { if (isUniqueConstraint(error)) return conflict(reply); throw error; }
  });

  app.get("/users/:id", { preHandler: requirePermission("user.view"), schema: { params: z.object({ id: uuid }) } }, async (request, reply) => {
    const user = await prisma.user.findFirst({ where: userFilter(request.params.id), select: {
      ...userSelect,
      roles: { select: { assignedAt: true, role: { select: { id: true, name: true, description: true, status: true, permissions: { select: { permission: { select: { name: true } } } } } } } },
      authors: { select: { assignedAt: true, author: { select: { id: true, slug: true, englishName: true, bengaliName: true, status: true } } } },
      refreshTokens: { select: { id: true, createdAt: true, expiresAt: true, revokedAt: true }, orderBy: { createdAt: "desc" }, take: 10 },
    } });
    if (!user) return reply.code(404).send({ message: "User not found" });
    const lastSuperAdmin = await isSuperAdmin(user.id) && await countOtherSuperAdmins(user.id) === 0;
    const lastPermissionManager = await userHasPermission(user.id, "permission.assign") && await countOtherPermissionManagers(user.id) === 0;
    return { ...user, protection: { lastSuperAdmin, lastPermissionManager } };
  });

  app.get("/users/:id/activity", { preHandler: [requirePermission("user.view"), requirePermission("logs.view")], schema: { params: z.object({ id: uuid }) } }, async (request, reply) => {
    const exists = await prisma.user.findFirst({ where: userFilter(request.params.id), select: { id: true } });
    if (!exists) return reply.code(404).send({ message: "User not found" });
    return prisma.auditLog.findMany({ where: { OR: [{ userId: request.params.id }, { entityType: "user", entityId: request.params.id }] }, select: { id: true, action: true, entityType: true, entityId: true, metadata: true, createdAt: true, user: { select: { id: true, username: true } } }, orderBy: { createdAt: "desc" }, take: 100 });
  });

  app.patch("/users/:id", { preHandler: requirePermission("user.edit"), schema: { params: z.object({ id: uuid }), body: z.object({ username: z.string().trim().min(1).max(80).optional(), email: z.string().trim().email().max(320).optional() }).strict().refine((body) => Object.keys(body).length > 0, "At least one profile field is required") } }, async (request, reply) => {
    const actorId = actor(request); const userId = request.params.id;
    try {
      const user = await prisma.user.update({ where: { id: userId, deletedAt: null }, data: { ...request.body, ...(request.body.email ? { email: request.body.email.toLowerCase() } : {}) }, select: userSelect });
      await audit("users.updated", actorId, "user", userId, { changedFields: Object.keys(request.body) });
      await eventBus.publish(EventTypes.UserUpdated, { userId, changedFields: Object.keys(request.body) }, actorId);
      return user;
    } catch (error) { if (isUniqueConstraint(error)) return conflict(reply); if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") return reply.code(404).send({ message: "User not found" }); throw error; }
  });

  app.post("/users/:id/block", { preHandler: requirePermission("user.block"), schema: { params: z.object({ id: uuid }) } }, async (request, reply) => {
    const actorId = actor(request); const userId = request.params.id;
    if (actorId === userId) return reply.code(409).send({ message: "You cannot block your own account" });
    const outcome = await prisma.$transaction(async (tx) => {
      await lockUserManagement(tx);
      const user = await tx.user.findFirst({ where: userFilter(userId), select: { id: true, status: true } });
      if (!user) return "not-found";
      if (user.status === RecordStatus.BLOCKED) return "already-blocked";
      if (await isSuperAdmin(userId, tx) && (await countOtherSuperAdmins(userId, tx)) === 0) return "last-super-admin";
      if (user.status === RecordStatus.ACTIVE && await tx.userRole.findFirst({ where: { userId, role: { status: RecordStatus.ACTIVE, permissions: { some: { permission: { name: "permission.assign", status: RecordStatus.ACTIVE } } } } } }) && (await countOtherPermissionManagers(userId, tx)) === 0) return "last-permission-manager";
      await tx.user.update({ where: { id: userId }, data: { status: RecordStatus.BLOCKED } });
      await tx.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
      return "blocked";
    });
    if (outcome === "not-found") return reply.code(404).send({ message: "User not found" });
    if (outcome === "already-blocked") return reply.code(409).send({ message: "User is already blocked" });
    if (outcome === "last-super-admin") return reply.code(409).send({ message: "The last active Super Admin cannot be removed, blocked, or demoted" });
    if (outcome === "last-permission-manager") return reply.code(409).send({ message: "The last active user with permission management capability cannot be removed" });
    await audit("users.blocked", actorId, "user", userId);
    await eventBus.publish(EventTypes.UserBlocked, { userId }, actorId);
    return { id: userId, status: RecordStatus.BLOCKED };
  });

  app.post("/users/:id/unblock", { preHandler: requirePermission("user.block"), schema: { params: z.object({ id: uuid }) } }, async (request, reply) => {
    const actorId = actor(request); const userId = request.params.id;
    const user = await prisma.user.findFirst({ where: userFilter(userId), select: { id: true, status: true } });
    if (!user) return reply.code(404).send({ message: "User not found" });
    if (user.status !== RecordStatus.BLOCKED) return reply.code(409).send({ message: "User is not blocked" });
    await prisma.user.update({ where: { id: userId }, data: { status: RecordStatus.ACTIVE } });
    await audit("users.unblocked", actorId, "user", userId);
    await eventBus.publish(EventTypes.UserUnblocked, { userId }, actorId);
    return { id: userId, status: RecordStatus.ACTIVE };
  });

  app.post("/users/:id/reset-password", { preHandler: requirePermission("user.reset_password"), schema: { params: z.object({ id: uuid }), body: z.object({ newPassword: z.string().min(12).max(128).optional() }).strict().optional() } }, async (request, reply) => {
    const actorId = actor(request); const userId = request.params.id;
    const user = await prisma.user.findFirst({ where: userFilter(userId), select: { id: true } });
    if (!user) return reply.code(404).send({ message: "User not found" });
    const temporaryPassword = request.body?.newPassword ?? randomBytes(24).toString("base64url");
    await prisma.$transaction([
      prisma.user.update({ where: { id: userId }, data: { passwordHash: await hashPassword(temporaryPassword) } }),
      prisma.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    await audit("users.password_reset", actorId, "user", userId);
    await eventBus.publish(EventTypes.UserPasswordReset, { userId }, actorId);
    return { temporaryPassword };
  });

  app.post("/users/:id/roles/:roleId", { preHandler: requirePermission("role.assign"), schema: { params: z.object({ id: uuid, roleId: uuid }) } }, async (request, reply) => {
    const actorId = actor(request); const { id: userId, roleId } = request.params;
    const user = await prisma.user.findFirst({ where: userFilter(userId), select: { id: true } });
    if (!user) return reply.code(404).send({ message: "User not found" });
    const role = await prisma.role.findFirst({ where: { id: roleId, status: RecordStatus.ACTIVE }, select: { id: true, name: true } });
    if (!role) return reply.code(404).send({ message: "Active role not found" });
    const actorPermissions = await prisma.permission.findMany({ where: { status: RecordStatus.ACTIVE, roles: { some: { role: { status: RecordStatus.ACTIVE, users: { some: { userId: actorId, user: { status: RecordStatus.ACTIVE } } } } } } }, select: { name: true } });
    const actorPermissionNames = new Set(actorPermissions.map(({ name }) => name));
    const rolePermissions = await prisma.rolePermission.findMany({ where: { roleId, permission: { status: RecordStatus.ACTIVE } }, select: { permission: { select: { name: true } } } });
    if (rolePermissions.some(({ permission }) => !actorPermissionNames.has(permission.name))) return reply.code(403).send({ message: "You cannot assign a role with permissions you do not hold" });
    const result = await prisma.userRole.createMany({ data: [{ userId, roleId, assignedBy: actorId }], skipDuplicates: true });
    if (result.count) {
      await audit("users.role_assigned", actorId, "user", userId, { roleId, roleName: role.name });
      await eventBus.publish(EventTypes.RoleAssigned, { userId, roleId }, actorId);
    }
    return reply.code(result.count ? 201 : 200).send({ userId, roleId, assigned: true });
  });

  app.delete("/users/:id/roles/:roleId", { preHandler: requirePermission("role.revoke"), schema: { params: z.object({ id: uuid, roleId: uuid }) } }, async (request, reply) => {
    const actorId = actor(request); const { id: userId, roleId } = request.params;
    const user = await prisma.user.findFirst({ where: userFilter(userId), select: { id: true } });
    if (!user) return reply.code(404).send({ message: "User not found" });
    const outcome = await prisma.$transaction(async (tx) => {
      await lockUserManagement(tx);
      const user = await tx.user.findFirst({ where: userFilter(userId), select: { id: true, status: true } });
      if (!user) return { error: "not-found" };
      const assignment = await tx.userRole.findUnique({ where: { userId_roleId: { userId, roleId } }, include: { role: { select: { name: true } } } });
      if (!assignment) return { error: "not-assigned" };
      const currentRoleIds = (await tx.userRole.findMany({ where: { userId }, select: { roleId: true } })).map(({ roleId: id }) => id);
      const remainingRoleIds = currentRoleIds.filter((id) => id !== roleId);
      if (assignment.role.name === "Super Admin" && await isSuperAdmin(userId, tx) && (await countOtherSuperAdmins(userId, tx)) === 0) return { error: "last-super-admin" };
      const hadManagerCapability = user.status === RecordStatus.ACTIVE && await hasPermissionInRoles(currentRoleIds, "permission.assign", tx);
      const keepsManagerCapability = await hasPermissionInRoles(remainingRoleIds, "permission.assign", tx);
      if (hadManagerCapability && !keepsManagerCapability && (await countOtherPermissionManagers(userId, tx)) === 0) return { error: "last-permission-manager" };
      if (actorId === userId) {
        for (const criticalPermission of ["user.view", "user.edit", "role.assign", "role.revoke", "permission.assign"]) {
          if (await hasPermissionInRoles(currentRoleIds, criticalPermission, tx) && !(await hasPermissionInRoles(remainingRoleIds, criticalPermission, tx))) return { error: "self-lockout" };
        }
      }
      await tx.userRole.delete({ where: { userId_roleId: { userId, roleId } } });
      return { roleName: assignment.role.name };
    });
    if ("error" in outcome) {
      if (outcome.error === "not-found") return reply.code(404).send({ message: "User not found" });
      if (outcome.error === "not-assigned") return reply.code(404).send({ message: "Role assignment not found" });
      if (outcome.error === "last-super-admin") return reply.code(409).send({ message: "The last active Super Admin cannot be removed, blocked, or demoted" });
      if (outcome.error === "last-permission-manager") return reply.code(409).send({ message: "The last active user with permission management capability cannot be removed" });
      return reply.code(409).send({ message: "You cannot remove your own last role that grants management access" });
    }
    await audit("users.role_revoked", actorId, "user", userId, { roleId, roleName: outcome.roleName });
    await eventBus.publish(EventTypes.RoleRevoked, { userId, roleId }, actorId);
    return reply.code(204).send();
  });

  app.post("/users/:id/authors/:authorId", { preHandler: requirePermission("author.assign"), schema: { params: z.object({ id: uuid, authorId: uuid }) } }, async (request, reply) => {
    const actorId = actor(request); const { id: userId, authorId } = request.params;
    const user = await prisma.user.findFirst({ where: userFilter(userId), select: { id: true } });
    if (!user) return reply.code(404).send({ message: "User not found" });
    const author = await prisma.author.findFirst({ where: { id: authorId, status: RecordStatus.ACTIVE }, select: { id: true, englishName: true } });
    if (!author) return reply.code(404).send({ message: "Active author not found" });
    const result = await prisma.userAuthor.createMany({ data: [{ userId, authorId, assignedBy: actorId }], skipDuplicates: true });
    if (result.count) {
      await audit("users.author_assigned", actorId, "user", userId, { authorId, authorName: author.englishName });
      await eventBus.publish(EventTypes.UserAuthorAssigned, { userId, authorId }, actorId);
    }
    return reply.code(result.count ? 201 : 200).send({ userId, authorId, assigned: true });
  });

  app.delete("/users/:id/authors/:authorId", { preHandler: requirePermission("author.revoke"), schema: { params: z.object({ id: uuid, authorId: uuid }) } }, async (request, reply) => {
    const actorId = actor(request); const { id: userId, authorId } = request.params;
    const result = await prisma.userAuthor.deleteMany({ where: { userId, authorId } });
    if (!result.count) return reply.code(404).send({ message: "Author assignment not found" });
    await audit("users.author_revoked", actorId, "user", userId, { authorId });
    await eventBus.publish(EventTypes.UserAuthorRevoked, { userId, authorId }, actorId);
    return reply.code(204).send();
  });

  app.delete("/users/:id", { preHandler: requirePermission("user.delete"), schema: { params: z.object({ id: uuid }) } }, async (request, reply) => {
    const actorId = actor(request); const userId = request.params.id;
    if (actorId === userId) return reply.code(409).send({ message: "You cannot delete your own account" });
    const outcome = await prisma.$transaction(async (tx) => {
      await lockUserManagement(tx);
      const user = await tx.user.findFirst({ where: userFilter(userId), select: { id: true, status: true } });
      if (!user) return "not-found";
      if (await isSuperAdmin(userId, tx) && (await countOtherSuperAdmins(userId, tx)) === 0) return "last-super-admin";
      if (user.status === RecordStatus.ACTIVE && await tx.userRole.findFirst({ where: { userId, role: { status: RecordStatus.ACTIVE, permissions: { some: { permission: { name: "permission.assign", status: RecordStatus.ACTIVE } } } } } }) && (await countOtherPermissionManagers(userId, tx)) === 0) return "last-permission-manager";
      await tx.user.update({ where: { id: userId }, data: { status: RecordStatus.INACTIVE, deletedAt: new Date() } });
      await tx.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
      return "deleted";
    });
    if (outcome === "not-found") return reply.code(404).send({ message: "User not found" });
    if (outcome === "last-super-admin") return reply.code(409).send({ message: "The last active Super Admin cannot be removed, blocked, or demoted" });
    if (outcome === "last-permission-manager") return reply.code(409).send({ message: "The last active user with permission management capability cannot be removed" });
    await audit("users.deleted", actorId, "user", userId, { softDeleted: true });
    await eventBus.publish(EventTypes.UserDeleted, { userId }, actorId);
    return reply.code(204).send();
  });
};

export default routes;
