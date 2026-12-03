import Fastify from "fastify";
import jwt from "@fastify/jwt";
import multipart from "@fastify/multipart";
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from "fastify-type-provider-zod";
import healthRoutes from "./routes/health.js";
import { env } from "./config/env.js";
import { prisma } from "./db/prisma.js";
import auditLogRoutes from "./routes/audit-logs.js";
import authRoutes from "./routes/auth.js";
import accessControlRoutes from "./routes/access-control.js";
import settingsNotificationRoutes from "./routes/settings-notifications.js";
import userRoutes from "./routes/users.js";
import authorRoutes from "./routes/authors.js";
import categoryRoutes from "./routes/categories.js";
import mediaRoutes from "./routes/media.js";
import articleRoutes from "./routes/articles.js";
import "./events/audit-consumer.js";
import { getConfiguredCorsOrigins } from "./services/settings.service.js";
import { startEventWorker } from "./events/event-worker.js";
import publicRoutes from "./routes/public.js";
import homepageRoutes from "./routes/homepage.js";
import breakingNewsRoutes from "./routes/breaking-news.js";
import menuRoutes from "./routes/menus.js";
import dashboardRoutes from "./routes/dashboard.js";
import searchRoutes from "./routes/search.js";
import systemRoutes from "./routes/system.js";
import pageRoutes from "./routes/pages.js";

export function buildApp() {
  const app = Fastify({ logger: true }).withTypeProvider<ZodTypeProvider>();
  let stopEventWorker: (() => void) | undefined;

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.register(multipart, { limits: { fileSize: 1024 * 1024 * 1024, files: 1, fields: 8, parts: 10 } });
  app.register(jwt, { secret: env.JWT_SECRET });
  app.addHook("onRequest", async (request, reply) => {
    const origin = request.headers.origin;
    if (origin && (await getConfiguredCorsOrigins()).includes(origin)) {
      reply.header("access-control-allow-origin", origin);
      reply.header("vary", "Origin");
      reply.header("access-control-allow-credentials", "true");
      reply.header("access-control-allow-methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
      reply.header("access-control-allow-headers", "Content-Type, Authorization");
    }
    if (request.method === "OPTIONS") return reply.code(204).send();
  });
  app.register(healthRoutes, { prefix: "/api/v1" });
  app.register(publicRoutes, { prefix: "/api/v1/public" });
  app.register(healthRoutes);
  app.register(auditLogRoutes, { prefix: "/api/v1" });
  app.register(authRoutes, { prefix: "/api/v1" });
  app.register(accessControlRoutes, { prefix: "/api/v1" });
  app.register(userRoutes, { prefix: "/api/v1" });
  app.register(authorRoutes, { prefix: "/api/v1" });
  app.register(categoryRoutes, { prefix: "/api/v1" });
  app.register(mediaRoutes, { prefix: "/api/v1" });
  app.register(articleRoutes, { prefix: "/api/v1" });
  app.register(pageRoutes, { prefix: "/api/v1" });
  app.register(homepageRoutes, { prefix: "/api/v1" });
  app.register(breakingNewsRoutes, { prefix: "/api/v1" });
  app.register(menuRoutes, { prefix: "/api/v1" });
  app.register(dashboardRoutes, { prefix: "/api/v1" });
  app.register(searchRoutes, { prefix: "/api/v1" });
  app.register(systemRoutes, { prefix: "/api/v1" });
  app.register(settingsNotificationRoutes, { prefix: "/api/v1" });
  app.addHook("onReady", async () => { stopEventWorker = startEventWorker(app.log); });
  app.addHook("onClose", async () => { await stopEventWorker?.(); await prisma.$disconnect(); });

  return app;
}
