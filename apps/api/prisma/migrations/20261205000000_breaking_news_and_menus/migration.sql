ALTER TABLE "articles"
  ADD COLUMN "breaking_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "breaking_priority" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "breaking_start_at" TIMESTAMP(3),
  ADD COLUMN "breaking_end_at" TIMESTAMP(3),
  ADD COLUMN "breaking_title_en" VARCHAR(300),
  ADD COLUMN "breaking_title_bn" VARCHAR(300);
CREATE INDEX "articles_breaking_enabled_breaking_priority_published_at_idx" ON "articles"("breaking_enabled", "breaking_priority", "published_at");
CREATE TYPE "MenuType" AS ENUM ('MAIN', 'TOP', 'FOOTER', 'MOBILE');
CREATE TABLE "menus" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(), "name" VARCHAR(160) NOT NULL, "type" "MenuType" NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "menus_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "menus_type_key" ON "menus"("type");
CREATE TABLE "menu_items" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(), "menu_id" UUID NOT NULL, "parent_id" UUID,
  "display_order" INTEGER NOT NULL DEFAULT 0, "enabled" BOOLEAN NOT NULL DEFAULT true, "open_in_new_tab" BOOLEAN NOT NULL DEFAULT false,
  "label_en" VARCHAR(200) NOT NULL, "label_bn" VARCHAR(200) NOT NULL,
  "internal_route" VARCHAR(500), "category_id" UUID, "author_id" UUID, "external_url" VARCHAR(2000),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "menu_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "menu_items_menu_id_fkey" FOREIGN KEY ("menu_id") REFERENCES "menus"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "menu_items_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "menu_items"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "menu_items_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "menu_items_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "authors"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "menu_items_menu_id_parent_id_display_order_idx" ON "menu_items"("menu_id", "parent_id", "display_order");
-- Database-level invariant: workflow paths cannot leave breaking news active on non-published articles.
CREATE FUNCTION deactivate_breaking_for_unpublished_article() RETURNS trigger AS $$
BEGIN
  IF NEW.status <> 'PUBLISHED' OR NEW.deleted_at IS NOT NULL THEN
    NEW.breaking_enabled := false;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER articles_breaking_status_guard BEFORE INSERT OR UPDATE OF status, deleted_at ON "articles"
FOR EACH ROW EXECUTE FUNCTION deactivate_breaking_for_unpublished_article();
CREATE FUNCTION audit_breaking_deactivation() RETURNS trigger AS $$
DECLARE event_id UUID := gen_random_uuid();
BEGIN
  IF OLD.breaking_enabled AND (NEW.status <> 'PUBLISHED' OR NEW.deleted_at IS NOT NULL) THEN
    INSERT INTO "audit_logs" ("id", "action", "user_id", "entity_type", "entity_id", "metadata", "created_at")
      VALUES (gen_random_uuid(), 'article.breaking_disabled', NULL, 'article', NEW.id, jsonb_build_object('reason', 'article_status_changed', 'from', OLD.status, 'to', NEW.status), CURRENT_TIMESTAMP);
    INSERT INTO "domain_events" ("id", "type", "payload", "status", "attempt_count", "created_at")
      VALUES (event_id, 'article.breaking_disabled', jsonb_build_object('articleId', NEW.id, 'reason', 'article_status_changed', 'from', OLD.status, 'to', NEW.status), 'pending', 0, CURRENT_TIMESTAMP);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER articles_breaking_deactivation_audit AFTER UPDATE OF status, deleted_at ON "articles"
FOR EACH ROW EXECUTE FUNCTION audit_breaking_deactivation();
