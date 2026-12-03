CREATE TYPE "CategoryStatus" AS ENUM ('PENDING', 'ACTIVE', 'REJECTED', 'INACTIVE');

ALTER TABLE "categories" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "categories"
ALTER COLUMN "status" TYPE "CategoryStatus"
USING (CASE "status"::text
  WHEN 'ACTIVE' THEN 'ACTIVE'
  WHEN 'INACTIVE' THEN 'INACTIVE'
  WHEN 'BLOCKED' THEN 'INACTIVE'
  ELSE 'INACTIVE'
END)::"CategoryStatus";
ALTER TABLE "categories" ALTER COLUMN "status" SET DEFAULT 'PENDING';

ALTER TABLE "categories" ADD COLUMN "parent_id" UUID;
CREATE INDEX "categories_parent_id_status_idx" ON "categories"("parent_id", "status");
ALTER TABLE "categories" ADD CONSTRAINT "categories_parent_id_fkey"
FOREIGN KEY ("parent_id") REFERENCES "categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "category_translations" ADD COLUMN "meta_title" VARCHAR(300);
ALTER TABLE "category_translations" ADD COLUMN "meta_description" TEXT;

CREATE TABLE "article_categories" (
  "article_id" UUID NOT NULL,
  "category_id" UUID NOT NULL,
  "assigned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "article_categories_pkey" PRIMARY KEY ("article_id", "category_id")
);
CREATE INDEX "article_categories_category_id_article_id_idx" ON "article_categories"("category_id", "article_id");
ALTER TABLE "article_categories" ADD CONSTRAINT "article_categories_article_id_fkey"
FOREIGN KEY ("article_id") REFERENCES "articles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "article_categories" ADD CONSTRAINT "article_categories_category_id_fkey"
FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
