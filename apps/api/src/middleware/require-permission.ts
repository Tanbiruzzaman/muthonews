import type { FastifyReply, FastifyRequest } from "fastify";
import { prisma } from "../db/prisma.js";
import { authenticate } from "./authenticate.js";

export async function userHasPermission(userId: string, permissionName: string) {
  const found = await prisma.permission.findFirst({
    where: { name: permissionName, status: "ACTIVE", roles: { some: { role: { status: "ACTIVE", users: { some: { userId, user: { status: "ACTIVE" } } } } } } },
    select: { id: true },
  });
  return Boolean(found);
}

export function requirePermission(permissionName: string) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    try { await authenticate(request, reply); }
    catch { return reply.code(401).send({ message: "Authentication required" }); }
    const userId = (request.user as { sub?: string }).sub;
    if (!userId) return reply.code(401).send({ message: "Authentication required" });
    if (!(await userHasPermission(userId, permissionName))) return reply.code(403).send({ message: `Missing ${permissionName} permission` });
  };
}
