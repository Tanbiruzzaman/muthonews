CREATE TABLE "homepage_blocks" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "type" VARCHAR(80) NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "display_order" INTEGER NOT NULL DEFAULT 0,
  "title_en" VARCHAR(200) NOT NULL DEFAULT '',
  "title_bn" VARCHAR(200) NOT NULL DEFAULT '',
  "article_limit" INTEGER NOT NULL DEFAULT 6,
  "config" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "homepage_blocks_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "homepage_blocks_enabled_display_order_idx" ON "homepage_blocks"("enabled", "display_order");
