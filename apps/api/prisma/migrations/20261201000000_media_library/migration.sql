CREATE TYPE "MediaStatus" AS ENUM ('PENDING', 'ACTIVE', 'REJECTED', 'ARCHIVED');
CREATE TYPE "MediaType" AS ENUM ('IMAGE', 'VIDEO', 'AUDIO', 'DOCUMENT', 'OTHER');

ALTER TABLE "media" RENAME COLUMN "filename" TO "original_filename";
ALTER TABLE "media" RENAME COLUMN "path" TO "storage_key";
ALTER TABLE "media" RENAME COLUMN "size" TO "file_size";
ALTER INDEX "media_path_key" RENAME TO "media_storage_key_key";

ALTER TABLE "media" ADD COLUMN "public_url" VARCHAR(2048);
ALTER TABLE "media" ADD COLUMN "stored_filename" VARCHAR(255);
ALTER TABLE "media" ADD COLUMN "extension" VARCHAR(20) NOT NULL DEFAULT '';
ALTER TABLE "media" ADD COLUMN "checksum" VARCHAR(64);
ALTER TABLE "media" ADD COLUMN "status" "MediaStatus" NOT NULL DEFAULT 'ACTIVE';
ALTER TABLE "media" ADD COLUMN "media_type" "MediaType" NOT NULL DEFAULT 'OTHER';
ALTER TABLE "media" ADD COLUMN "width" INTEGER;
ALTER TABLE "media" ADD COLUMN "height" INTEGER;
ALTER TABLE "media" ADD COLUMN "focus_x" DOUBLE PRECISION;
ALTER TABLE "media" ADD COLUMN "focus_y" DOUBLE PRECISION;
ALTER TABLE "media" ADD COLUMN "credit" VARCHAR(300);
ALTER TABLE "media" ADD COLUMN "copyright" VARCHAR(500);
ALTER TABLE "media" ADD COLUMN "source" VARCHAR(1000);
ALTER TABLE "media" ADD COLUMN "license" VARCHAR(300);
ALTER TABLE "media" ADD COLUMN "approved_by" UUID;
ALTER TABLE "media" ADD COLUMN "approved_at" TIMESTAMP(3);
ALTER TABLE "media" ADD COLUMN "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

UPDATE "media" SET
  "public_url" = '/api/v1/media-files/' || ltrim("storage_key", '/'),
  "stored_filename" = "original_filename",
  "extension" = lower(COALESCE(substring("original_filename" from '\.([^.]+)$'), '')),
  "media_type" = CASE
    WHEN "mime_type" LIKE 'image/%' THEN 'IMAGE'::"MediaType"
    WHEN "mime_type" LIKE 'video/%' THEN 'VIDEO'::"MediaType"
    WHEN "mime_type" LIKE 'audio/%' THEN 'AUDIO'::"MediaType"
    WHEN "mime_type" IN ('application/pdf', 'text/plain', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') THEN 'DOCUMENT'::"MediaType"
    ELSE 'OTHER'::"MediaType"
  END;

ALTER TABLE "media" ALTER COLUMN "public_url" SET NOT NULL;
ALTER TABLE "media" ALTER COLUMN "stored_filename" SET NOT NULL;
ALTER TABLE "media" ALTER COLUMN "status" SET DEFAULT 'PENDING';
ALTER TABLE "media" ALTER COLUMN "updated_at" DROP DEFAULT;

CREATE UNIQUE INDEX "media_checksum_key" ON "media"("checksum");
CREATE INDEX "media_status_media_type_created_at_idx" ON "media"("status", "media_type", "created_at");
ALTER TABLE "media" ADD CONSTRAINT "media_approved_by_fkey"
FOREIGN KEY ("approved_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "article_media" (
  "article_id" UUID NOT NULL,
  "media_id" UUID NOT NULL,
  "attached_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "article_media_pkey" PRIMARY KEY ("article_id", "media_id")
);
CREATE INDEX "article_media_media_id_article_id_idx" ON "article_media"("media_id", "article_id");
ALTER TABLE "article_media" ADD CONSTRAINT "article_media_article_id_fkey"
FOREIGN KEY ("article_id") REFERENCES "articles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "article_media" ADD CONSTRAINT "article_media_media_id_fkey"
FOREIGN KEY ("media_id") REFERENCES "media"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
