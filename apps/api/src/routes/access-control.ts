import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { FastifyReply } from "fastify";
import { Prisma, RecordStatus } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../db/prisma.js";
import { audit } from "../services/auth.service.js";
import { requirePermission, userHasPermission } from "../middleware/require-permission.js";
import { eventBus } from "../events/event-bus.js";

class RolePolicyError extends Error {}
function rolePolicyFailure(error: unknown, reply: FastifyReply) {
  if (error instanceof RolePolicyError) return reply.code(409).send({ message: error.message });
  throw error;
}

const uuid = z.string().uuid();
const roleInput = z.object({ name: z.string().min(1).max(120), description: z.string().nullable().optional(), status: z.nativeEnum(RecordStatus).optional() });
const includeRole = { permissions: { include: { permission: true } }, _count: { select: { users: true } } } satisfies Prisma.RoleInclude;
const lock = (tx: Prisma.TransactionClient) => tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(7241938022)`);
const permissionManagerCount = (tx: Prisma.TransactionClient) => tx.role.count({ where: { status: RecordStatus.ACTIVE, permissions: { some: { permission: { name: "permission.assign", status: RecordStatus.ACTIVE } } } } });
const permissionManagerRole = (roleId: string, tx: Prisma.TransactionClient) => tx.role.findFirst({ where: { id: roleId, status: RecordStatus.ACTIVE, permissions: { some: { permission: { name: "permission.assign", status: RecordStatus.ACTIVE } } } }, select: { id: true } });

const routes: FastifyPluginAsyncZod = async (app) => {
  app.get("/roles", { preHandler: requirePermission("role.view") }, async () => prisma.role.findMany({ include: includeRole, orderBy: { name: "asc" } }));
  app.post("/roles", { preHandler: requirePermission("role.create"), schema: { body: roleInput } }, async (request, reply) => {
    const actorId = (request.user as { sub: string }).sub;
    const role = await prisma.role.create({ data: request.body, include: includeRole });
    await audit("role.created", actorId, "role", role.id);
    await eventBus.publish("role.created", { roleId: role.id, name: role.name }, actorId);
    return reply.code(201).send(role);
  });
  app.get("/roles/:id", { preHandler: requirePermission("role.view"), schema: { params: z.object({ id: uuid }) } }, async (request, reply) => {
    const role = await prisma.role.findUnique({ where: { id: request.params.id }, include: includeRole });
    if (!role) return reply.code(404).send({ message: "Role not found" });
    return role;
  });
  app.patch("/roles/:id", { preHandler: requirePermission("role.edit"), schema: { params: z.object({ id: uuid }), body: roleInput.partial().refine((value) => Object.keys(value).length > 0, "Provide at least one field") } }, async (request, reply) => {
    const actorId = (request.user as { sub: string }).sub;
    const roleId = request.params.id;
    try {
      const role = await prisma.$transaction(async (tx) => {
        await lock(tx);
        const existing = await tx.role.findUnique({ where: { id: roleId } });
        if (!existing) return null;
        if (request.body.status && request.body.status !== RecordStatus.ACTIVE && await permissionManagerRole(roleId, tx)) {
          if (await permissionManagerCount(tx) <= 1) throw new RolePolicyError("Cannot remove the final permission management role");
          const actorKeepsManagement = await tx.userRole.count({ where: { userId: actorId, roleId: { not: roleId }, role: { status: RecordStatus.ACTIVE, permissions: { some: { permission: { name: "permission.assign", status: RecordStatus.ACTIVE } } } } } });
          if (actorId && actorKeepsManagement === 0 && (await tx.userRole.count({ where: { userId: actorId, roleId } })) > 0) throw new RolePolicyError("This action would remove your permission management access");
        }
        return tx.role.update({ where: { id: roleId }, data: request.body, include: includeRole });
      });
      if (!role) return reply.code(404).send({ message: "Role not found" });
      await audit("role.updated", actorId, "role", roleId, { changedFields: Object.keys(request.body) });
      await eventBus.publish("role.updated", { roleId, changedFields: Object.keys(request.body) }, actorId);
      return role;
    } catch (error) { return rolePolicyFailure(error, reply); }
  });
  app.delete("/roles/:id", { preHandler: requirePermission("role.delete"), schema: { params: z.object({ id: uuid }) } }, async (request, reply) => {
    const actorId = (request.user as { sub: string }).sub;
    const roleId = request.params.id;
    try {
      const role = await prisma.$transaction(async (tx) => {
        await lock(tx);
        const existing = await tx.role.findUnique({ where: { id: roleId }, include: { permissions: { include: { permission: true } }, users: { select: { userId: true } } } });
        if (!existing) return null;
        const manages = existing.status === RecordStatus.ACTIVE && existing.permissions.some((item) => item.permission.name === "permission.assign" && item.permission.status === RecordStatus.ACTIVE);
        if (manages && await permissionManagerCount(tx) <= 1) throw new RolePolicyError("Cannot delete the final permission management role");
        if (manages && existing.users.some((item) => item.userId === actorId) && !(await tx.userRole.count({ where: { userId: actorId, roleId: { not: roleId }, role: { status: RecordStatus.ACTIVE, permissions: { some: { permission: { name: "permission.assign", status: RecordStatus.ACTIVE } } } } } }))) throw new RolePolicyError("This action would remove your permission management access");
        const allPermissionIds = (await tx.permission.findMany({ where: { status: RecordStatus.ACTIVE }, select: { id: true } })).map(({ id }) => id).sort();
        const currentIds = existing.permissions.filter((item) => item.permission.status === RecordStatus.ACTIVE).map(({ permission }) => permission.id).sort();
        const isSuperAdmin = allPermissionIds.length > 0 && currentIds.length === allPermissionIds.length && currentIds.every((permissionId, index) => permissionId === allPermissionIds[index]);
        if (isSuperAdmin) {
          const candidates = await tx.role.findMany({ where: { id: { not: roleId }, status: RecordStatus.ACTIVE }, select: { permissions: { where: { permission: { status: RecordStatus.ACTIVE } }, select: { permissionId: true } } } });
          const hasEquivalentSuperAdmin = candidates.some(({ permissions }) => { const ids = permissions.map(({ permissionId }) => permissionId).sort(); return ids.length === allPermissionIds.length && ids.every((permissionId, index) => permissionId === allPermissionIds[index]); });
          if (!hasEquivalentSuperAdmin) throw new RolePolicyError("Cannot delete the final Super Admin role");
        }
        await tx.role.delete({ where: { id: roleId } });
        return existing;
      });
      if (!role) return reply.code(404).send({ message: "Role not found" });
      await audit("role.deleted", actorId, "role", roleId);
      await eventBus.publish("role.deleted", { roleId, name: role.name }, actorId);
      return reply.code(204).send();
    } catch (error) { return rolePolicyFailure(error, reply); }
  });
  app.post("/roles/:id/block", { preHandler: requirePermission("role.edit"), schema: { params: z.object({ id: uuid }) } }, async (request, reply) => setRoleStatus(request.params.id, RecordStatus.BLOCKED, (request.user as { sub: string }).sub, reply));
  app.post("/roles/:id/unblock", { preHandler: requirePermission("role.edit"), schema: { params: z.object({ id: uuid }) } }, async (request, reply) => setRoleStatus(request.params.id, RecordStatus.ACTIVE, (request.user as { sub: string }).sub, reply));
  app.get("/roles/:id/permissions", { preHandler: requirePermission("permission.view"), schema: { params: z.object({ id: uuid }) } }, async (request, reply) => {
    const role = await prisma.role.findUnique({ where: { id: request.params.id }, select: { permissions: { include: { permission: true } } } });
    if (!role) return reply.code(404).send({ message: "Role not found" });
    return role.permissions.map(({ permission }) => permission);
  });
  app.post("/roles/:id/permissions/:permissionId", { preHandler: requirePermission("permission.assign"), schema: { params: z.object({ id: uuid, permissionId: uuid }) } }, async (request, reply) => {
    const { id: roleId, permissionId } = request.params; const actorId = (request.user as { sub: string }).sub;
    const role = await prisma.role.findUnique({ where: { id: roleId }, select: { status: true } });
    if (!role) return reply.code(404).send({ message: "Role not found" });
    if (role.status !== RecordStatus.ACTIVE) return reply.code(409).send({ message: "Blocked roles cannot be assigned permissions" });
    const permission = await prisma.permission.findUnique({ where: { id: permissionId } });
    if (!permission) return reply.code(404).send({ message: "Permission not found" });
    if (permission.status !== RecordStatus.ACTIVE) return reply.code(409).send({ message: "Inactive permissions cannot be assigned" });
    if (!(await userHasPermission(actorId, permission.name))) return reply.code(403).send({ message: "You cannot grant a permission you do not hold" });
    const result = await prisma.rolePermission.createMany({ data: [{ roleId, permissionId }], skipDuplicates: true });
    if (result.count) { await audit("role.permission.assigned", actorId, "role", roleId, { permissionId }); await eventBus.publish("role.permission.assigned", { roleId, permissionId, permission: permission.name }, actorId); }
    return reply.code(result.count ? 201 : 200).send({ assigned: result.count > 0 });
  });
  app.delete("/roles/:id/permissions/:permissionId", { preHandler: requirePermission("permission.assign"), schema: { params: z.object({ id: uuid, permissionId: uuid }) } }, async (request, reply) => {
    const { id: roleId, permissionId } = request.params; const actorId = (request.user as { sub: string }).sub;
    try {
      const removed = await prisma.$transaction(async (tx) => {
        await lock(tx);
        const role = await tx.role.findUnique({ where: { id: roleId }, select: { id: true, status: true } });
        if (!role) return null;
        const permission = await tx.permission.findUnique({ where: { id: permissionId } });
        if (!permission) return "permission-missing" as const;
        if (permission.name === "permission.assign" && role.status === RecordStatus.ACTIVE && await permissionManagerCount(tx) <= 1) throw new RolePolicyError("Cannot remove the final permission management capability");
        if (permission.name === "permission.assign" && role.status === RecordStatus.ACTIVE) {
          const userHasRole = await tx.userRole.count({ where: { userId: actorId, roleId } });
          const alternate = await tx.userRole.count({ where: { userId: actorId, roleId: { not: roleId }, role: { status: RecordStatus.ACTIVE, permissions: { some: { permission: { name: "permission.assign", status: RecordStatus.ACTIVE } } } } } });
          if (userHasRole && !alternate) throw new RolePolicyError("This action would remove your permission management access");
        }
        return (await tx.rolePermission.deleteMany({ where: { roleId, permissionId } })).count > 0;
      });
      if (removed === null) return reply.code(404).send({ message: "Role not found" });
      if (removed === "permission-missing") return reply.code(404).send({ message: "Permission not found" });
      if (removed) { const permission = await prisma.permission.findUnique({ where: { id: permissionId }, select: { name: true } }); await audit("role.permission.removed", actorId, "role", roleId, { permissionId }); await eventBus.publish("role.permission.removed", { roleId, permissionId, permission: permission?.name }, actorId); }
      return reply.code(204).send();
    } catch (error) { return rolePolicyFailure(error, reply); }
  });
  app.get("/permissions", { preHandler: requirePermission("permission.view") }, async () => prisma.permission.findMany({ where: { status: RecordStatus.ACTIVE }, orderBy: { name: "asc" } }));
};

async function setRoleStatus(roleId: string, status: RecordStatus, actorId: string, reply: FastifyReply) {
  try {
    const role = await prisma.$transaction(async (tx) => {
      await lock(tx);
      const current = await tx.role.findUnique({ where: { id: roleId } });
      if (!current) return null;
      if (status !== RecordStatus.ACTIVE && await permissionManagerRole(roleId, tx)) {
        if (await permissionManagerCount(tx) <= 1) throw new RolePolicyError("Cannot block the final permission management role");
        const hasAlternate = await tx.userRole.count({ where: { userId: actorId, roleId: { not: roleId }, role: { status: RecordStatus.ACTIVE, permissions: { some: { permission: { name: "permission.assign", status: RecordStatus.ACTIVE } } } } } });
        if (!hasAlternate && await tx.userRole.count({ where: { userId: actorId, roleId } })) throw new RolePolicyError("This action would remove your permission management access");
      }
      return tx.role.update({ where: { id: roleId }, data: { status }, include: includeRole });
    });
    if (!role) return reply.code(404).send({ message: "Role not found" });
    const blocked = status !== RecordStatus.ACTIVE;
    await audit(blocked ? "role.blocked" : "role.unblocked", actorId, "role", roleId);
    await eventBus.publish(blocked ? "role.blocked" : "role.unblocked", { roleId, name: role.name }, actorId);
    return role;
  } catch (error) { return rolePolicyFailure(error, reply); }
}

export default routes;
