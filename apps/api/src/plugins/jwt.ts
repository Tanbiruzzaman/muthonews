import jwt from "@fastify/jwt";
import type { FastifyPluginAsync } from "fastify";
import { env } from "../config/env.js";

const jwtPlugin: FastifyPluginAsync = async (app) => {
  await app.register(jwt, { secret: env.JWT_SECRET });
};

export default jwtPlugin;
