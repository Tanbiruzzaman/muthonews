import type { FastifyInstance } from "fastify";

export function signAccessToken(app: FastifyInstance, userId: string): string {
  return app.jwt.sign({ sub: userId }, { expiresIn: "15m" });
}
