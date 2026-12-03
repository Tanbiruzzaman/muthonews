import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { authenticate } from "../middleware/authenticate.js";
import { changePassword, login, refresh, revokeAllRefreshTokens, revokeRefreshToken } from "../services/auth.service.js";

const authRoutes: FastifyPluginAsyncZod = async (app) => {
  app.post("/auth/login", { schema: { body: z.object({ email: z.string().email(), password: z.string().min(1) }) } }, async (request, reply) => {
    const result = await login(app, request.body.email, request.body.password, request.ip);
    if (result && "rateLimited" in result) return reply.header("Retry-After", String(result.retryAfterSeconds)).code(429).send({ message: "Too many login attempts. Try again later." });
    if (!result) return reply.code(401).send({ message: "Invalid email or password" });
    return result;
  });
  app.post("/auth/refresh", { schema: { body: z.object({ refreshToken: z.string().min(1) }) } }, async (request, reply) => {
    const result = await refresh(app, request.body.refreshToken);
    if (!result) return reply.code(401).send({ message: "Invalid or expired refresh token" });
    return result;
  });
  app.post("/auth/logout", { schema: { body: z.object({ refreshToken: z.string().min(1) }) } }, async (request) => {
    await revokeRefreshToken(request.body.refreshToken);
    return { success: true };
  });
  app.post("/auth/logout-all", { preHandler: authenticate }, async (request) => {
    const userId = (request.user as { sub: string }).sub;
    await revokeAllRefreshTokens(userId);
    return { success: true };
  });
  app.post("/auth/change-password", { preHandler: authenticate, schema: { body: z.object({ currentPassword: z.string().min(1), newPassword: z.string().min(12) }) } }, async (request, reply) => {
    const userId = (request.user as { sub: string }).sub;
    if (!(await changePassword(userId, request.body.currentPassword, request.body.newPassword))) return reply.code(400).send({ message: "Current password is incorrect" });
    return { success: true };
  });
};

export default authRoutes;
