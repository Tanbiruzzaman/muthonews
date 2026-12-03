CREATE TABLE "article_authors" (
  "article_id" UUID NOT NULL,
  "author_id" UUID NOT NULL,
  "display_order" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "article_authors_pkey" PRIMARY KEY ("article_id", "author_id")
);

CREATE INDEX "article_authors_author_id_display_order_idx" ON "article_authors"("author_id", "display_order");

ALTER TABLE "article_authors" ADD CONSTRAINT "article_authors_article_id_fkey"
  FOREIGN KEY ("article_id") REFERENCES "articles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "article_authors" ADD CONSTRAINT "article_authors_author_id_fkey"
  FOREIGN KEY ("author_id") REFERENCES "authors"("id") ON DELETE CASCADE ON UPDATE CASCADE;
