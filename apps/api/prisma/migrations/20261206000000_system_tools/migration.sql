CREATE TABLE "system_settings" (
  "id" INTEGER NOT NULL DEFAULT 1,
  "maintenance_enabled" BOOLEAN NOT NULL DEFAULT false,
  "maintenance_message_en" VARCHAR(2000) NOT NULL DEFAULT 'We’ll be back soon.',
  "maintenance_message_bn" VARCHAR(2000) NOT NULL DEFAULT 'আমরা শীঘ্রই ফিরে আসব।',
  "allow_administrators" BOOLEAN NOT NULL DEFAULT true,
  "estimated_return_at" TIMESTAMP(3),
  "storage_warning_percent" INTEGER NOT NULL DEFAULT 80,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "system_settings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "system_settings_storage_warning_percent_check" CHECK ("storage_warning_percent" BETWEEN 1 AND 100)
);
INSERT INTO "system_settings" ("id") VALUES (1) ON CONFLICT ("id") DO NOTHING;
