import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { healthController } from "../controllers/health.controller.js";

const healthRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    "/health",
    {
      schema: {
        response: {
          200: z.object({
            status: z.literal("ok"),
            database: z.literal("connected"),
          }),
          503: z.object({ status: z.literal("error"), database: z.literal("disconnected") }),
        },
      },
    },
    healthController,
  );
};

export default healthRoutes;
