import { prisma } from "../db/prisma.js";

export async function getHealth() {
  let database: "connected" | "disconnected" = "connected";
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    database = "disconnected";
  }
  return database === "connected"
    ? { status: "ok" as const, database }
    : { status: "error" as const, database };
}
