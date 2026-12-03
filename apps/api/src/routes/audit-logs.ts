import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { authenticate } from "../middleware/authenticate.js";
import { userHasPermission } from "../middleware/require-permission.js";
import { permanentlyDeleteAuditLogs } from "../services/audit-log.service.js";

const auditLogRoutes: FastifyPluginAsyncZod = async (app) => {
  app.delete(
    "/audit-logs",
    {
      preHandler: authenticate,
      schema: {
        body: z.object({ ids: z.array(z.string().uuid()).min(1).max(500) }),
        response: {
          200: z.object({ deletedCount: z.number().int().nonnegative() }),
          401: z.object({ message: z.string() }),
          403: z.object({ message: z.string() }),
        },
      },
    },
    async (request, reply) => {
      const userId = (request.user as { sub?: string }).sub;
      if (!userId) return reply.code(401).send({ message: "Authentication required" });
      if (!(await userHasPermission(userId, "logs.delete"))) {
        return reply.code(403).send({ message: "Missing logs.delete permission" });
      }
      const deletedCount = await permanentlyDeleteAuditLogs(userId, request.body.ids);
      return { deletedCount };
    },
  );
};

export default auditLogRoutes;
