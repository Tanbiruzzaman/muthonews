import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().default("0.0.0.0"),
  PORT: z.coerce.number().int().positive().default(3001),
  CORS_ORIGINS: z.string().default("http://localhost:4321,http://localhost:4322,https://muthonews.com,https://newsroom.muthonews.com"),
  DATABASE_URL: z.string()
    .min(1, "DATABASE_URL is required")
    .url("DATABASE_URL must be a valid PostgreSQL connection URL")
    .refine((value) => value.startsWith("postgresql://") || value.startsWith("postgres://"), "DATABASE_URL must use the PostgreSQL protocol"),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  SUPER_ADMIN_EMAIL: z.string().email("SUPER_ADMIN_EMAIL must be a valid email address"),
  SUPER_ADMIN_PASSWORD: z.string().min(12, "SUPER_ADMIN_PASSWORD must be at least 12 characters"),
  PUBLIC_SITE_REBUILD_WEBHOOK_URL: z.string().url().optional(),
});

const result = envSchema.safeParse(process.env);
if (!result.success) {
  const details = result.error.issues.map(({ path, message }) => `  - ${path.join(".")}: ${message}`).join("\n");
  throw new Error(`Invalid API environment configuration:\n${details}\nCopy apps/api/.env.example to apps/api/.env and set the required values.`);
}

export const env = result.data;
export const corsOrigins = env.CORS_ORIGINS.split(",").map((origin) => origin.trim()).filter(Boolean);
