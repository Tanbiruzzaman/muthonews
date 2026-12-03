CREATE TYPE "article_status_workflow" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'SCHEDULED', 'PUBLISHED', 'ARCHIVED');

ALTER TABLE "articles"
  ALTER COLUMN "status" DROP DEFAULT,
  ALTER COLUMN "status" TYPE "article_status_workflow"
  USING (CASE "status"::text
    WHEN 'IN_REVIEW' THEN 'SUBMITTED'
    WHEN 'REJECTED' THEN 'DRAFT'
    ELSE "status"::text
  END)::"article_status_workflow",
  ALTER COLUMN "status" SET DEFAULT 'DRAFT';

DROP TYPE "ArticleStatus";
ALTER TYPE "article_status_workflow" RENAME TO "ArticleStatus";

ALTER TABLE "articles" ADD COLUMN "rejection_reason" TEXT;
ALTER TABLE "articles" ADD COLUMN "scheduled_by_user_id" UUID;
ALTER TABLE "articles" ADD CONSTRAINT "articles_scheduled_by_user_id_fkey" FOREIGN KEY ("scheduled_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "articles_status_scheduled_at_idx" ON "articles"("status", "scheduled_at");
