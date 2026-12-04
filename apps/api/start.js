import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";

const apiRoot = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(apiRoot, ".env") });

const migration = spawnSync(
  process.execPath,
  [
    resolve(apiRoot, "node_modules/prisma/build/index.js"),
    "migrate",
    "deploy",
    "--schema",
    resolve(apiRoot, "prisma/schema.prisma"),
  ],
  { cwd: apiRoot, env: process.env, stdio: "inherit" },
);

if (migration.error) {
  console.error("Failed to start Prisma migrations:", migration.error);
  process.exit(1);
}
if (migration.status !== 0) process.exit(migration.status ?? 1);

await import("./dist/server.js");
