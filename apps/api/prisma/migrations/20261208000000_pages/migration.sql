CREATE TYPE "PageStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');
CREATE TABLE "pages" (
 "id" UUID NOT NULL DEFAULT gen_random_uuid(), "slug" VARCHAR(220) NOT NULL,
 "title_bn" VARCHAR(300) NOT NULL DEFAULT '', "title_en" VARCHAR(300) NOT NULL DEFAULT '',
 "content_bn" TEXT NOT NULL DEFAULT '', "content_en" TEXT NOT NULL DEFAULT '',
 "summary_bn" TEXT, "summary_en" TEXT, "seo_title_bn" VARCHAR(300), "seo_title_en" VARCHAR(300),
 "seo_description_bn" TEXT, "seo_description_en" TEXT, "status" "PageStatus" NOT NULL DEFAULT 'DRAFT',
 "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "pages_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "pages_slug_key" ON "pages"("slug");
CREATE INDEX "pages_status_updated_at_idx" ON "pages"("status", "updated_at");
