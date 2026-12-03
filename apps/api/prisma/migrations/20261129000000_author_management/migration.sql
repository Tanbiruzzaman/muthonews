CREATE TYPE "AuthorType" AS ENUM ('PERSON', 'ORGANIZATION', 'AGENCY');

ALTER TABLE "authors"
ADD COLUMN "type" "AuthorType" NOT NULL DEFAULT 'PERSON';

ALTER TABLE "articles"
ADD COLUMN "author_id" UUID;

CREATE INDEX "articles_author_id_status_idx" ON "articles"("author_id", "status");

ALTER TABLE "articles"
ADD CONSTRAINT "articles_author_id_fkey"
FOREIGN KEY ("author_id") REFERENCES "authors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
