CREATE TYPE "FeaturedMediaMode" AS ENUM ('SHARED', 'LANGUAGE_SPECIFIC');

ALTER TABLE "article_translations" ADD COLUMN "slug" VARCHAR(220);
UPDATE "article_translations" AS translation
SET "slug" = CASE WHEN translation."language_code" = 'bn' THEN left(article."slug", 217) || '-bn' ELSE article."slug" END
FROM "articles" AS article
WHERE translation."article_id" = article."id";
ALTER TABLE "article_translations" ALTER COLUMN "title" DROP NOT NULL;
ALTER TABLE "article_translations" ALTER COLUMN "content" DROP NOT NULL;
ALTER TABLE "article_translations" RENAME COLUMN "content" TO "body";
ALTER TABLE "article_translations" ALTER COLUMN "language_code" TYPE VARCHAR(2);
ALTER TABLE "article_translations" ALTER COLUMN "slug" SET NOT NULL;
CREATE UNIQUE INDEX "article_translations_language_code_slug_key" ON "article_translations"("language_code", "slug");
INSERT INTO "article_translations" ("id", "article_id", "language_code", "title", "summary", "body", "seo_title", "seo_description", "slug")
SELECT gen_random_uuid(), article."id", 'en', NULL, NULL, NULL, NULL, NULL, article."slug"
FROM "articles" AS article
WHERE NOT EXISTS (SELECT 1 FROM "article_translations" AS translation WHERE translation."article_id" = article."id" AND translation."language_code" = 'en');

ALTER TABLE "articles" DROP CONSTRAINT "articles_created_by_fkey";
ALTER TABLE "articles" DROP CONSTRAINT "articles_published_by_fkey";
ALTER TABLE "articles" RENAME COLUMN "created_by" TO "creator_user_id";
ALTER TABLE "articles" RENAME COLUMN "published_by" TO "publisher_user_id";
ALTER TABLE "articles" ADD CONSTRAINT "articles_creator_user_id_fkey" FOREIGN KEY ("creator_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "articles" ADD CONSTRAINT "articles_publisher_user_id_fkey" FOREIGN KEY ("publisher_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "articles" ADD COLUMN "scheduled_at" TIMESTAMP(3);
ALTER TABLE "articles" ADD COLUMN "featured_media_mode" "FeaturedMediaMode" NOT NULL DEFAULT 'SHARED';
ALTER TABLE "articles" ADD COLUMN "featured_media_shared_id" UUID;
ALTER TABLE "articles" ADD COLUMN "featured_media_en_id" UUID;
ALTER TABLE "articles" ADD COLUMN "featured_media_bn_id" UUID;
ALTER TABLE "articles" ADD COLUMN "deleted_at" TIMESTAMP(3);
ALTER TABLE "articles" DROP COLUMN "slug";
DROP INDEX "articles_status_published_at_idx";
CREATE INDEX "articles_status_updated_at_idx" ON "articles"("status", "updated_at");
CREATE INDEX "articles_deleted_at_idx" ON "articles"("deleted_at");

ALTER TABLE "articles" ADD CONSTRAINT "articles_featured_media_shared_id_fkey" FOREIGN KEY ("featured_media_shared_id") REFERENCES "media"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "articles" ADD CONSTRAINT "articles_featured_media_en_id_fkey" FOREIGN KEY ("featured_media_en_id") REFERENCES "media"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "articles" ADD CONSTRAINT "articles_featured_media_bn_id_fkey" FOREIGN KEY ("featured_media_bn_id") REFERENCES "media"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "article_editors" (
  "article_id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "first_edited_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "last_edited_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "article_editors_pkey" PRIMARY KEY ("article_id", "user_id")
);
CREATE INDEX "article_editors_user_id_last_edited_at_idx" ON "article_editors"("user_id", "last_edited_at");
ALTER TABLE "article_editors" ADD CONSTRAINT "article_editors_article_id_fkey" FOREIGN KEY ("article_id") REFERENCES "articles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "article_editors" ADD CONSTRAINT "article_editors_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
INSERT INTO "article_editors" ("article_id", "user_id", "last_edited_at")
SELECT "id", "creator_user_id", "updated_at" FROM "articles";

DROP TABLE "article_revisions";
