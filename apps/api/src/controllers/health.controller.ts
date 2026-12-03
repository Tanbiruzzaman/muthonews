import { getHealth } from "../services/health.service.js";

export async function healthController(_request: unknown, reply: { code: (status: number) => unknown }) {
  const health = await getHealth();
  if (health.database !== "connected") reply.code(503);
  return health;
}
