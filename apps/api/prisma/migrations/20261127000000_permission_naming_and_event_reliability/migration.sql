-- Migrate old role grants into the canonical singular permission catalog.
CREATE TEMPORARY TABLE "permission_aliases" ("legacy" TEXT PRIMARY KEY, "canonical" TEXT);
INSERT INTO "permission_aliases" ("legacy", "canonical") VALUES
  ('users.list', 'user.view'), ('users.create', 'user.create'), ('users.update', 'user.edit'), ('users.delete', 'user.delete'),
  ('roles.list', 'role.view'), ('roles.create', 'role.create'), ('roles.update', 'role.edit'), ('roles.delete', 'role.delete'),
  ('permissions.list', 'permission.view'), ('role.rename', 'role.edit'), ('role.block', 'role.edit'),
  ('article.unpublish', 'article.publish'), ('article.schedule', 'article.publish'), ('article.archive', 'article.edit'), ('article.restore', 'article.edit'),
  ('logs.hide', NULL), ('logs.restore', NULL);

INSERT INTO "permissions" ("id", "name", "description", "status", "created_at", "updated_at")
SELECT gen_random_uuid(), names.name, 'Canonical permission', 'ACTIVE', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM (VALUES
  ('user.view'), ('user.create'), ('user.edit'), ('user.delete'), ('user.block'), ('user.reset_password'),
  ('role.view'), ('role.create'), ('role.edit'), ('role.delete'), ('role.assign'), ('role.revoke'),
  ('permission.view'), ('permission.create'), ('permission.edit'), ('permission.delete'), ('permission.assign'),
  ('author.view'), ('author.create'), ('author.edit'), ('author.delete'), ('author.assign'), ('author.revoke'),
  ('article.view'), ('article.create'), ('article.edit'), ('article.delete'), ('article.submit'), ('article.approve'), ('article.reject'), ('article.publish'),
  ('category.view'), ('category.create'), ('category.edit'), ('category.delete'), ('category.approve'),
  ('media.view'), ('media.upload'), ('media.edit'), ('media.delete'), ('media.approve'),
  ('settings.view'), ('settings.manage'), ('logs.view'), ('logs.view_hidden'), ('logs.delete'), ('logs.manage_retention'), ('logs.export')
) AS names(name)
ON CONFLICT ("name") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id", "assigned_at")
SELECT old_grants."role_id", canonical."id", old_grants."assigned_at"
FROM "role_permissions" old_grants
JOIN "permissions" old_permission ON old_permission."id" = old_grants."permission_id"
JOIN "permission_aliases" aliases ON aliases."legacy" = old_permission."name" AND aliases."canonical" IS NOT NULL
JOIN "permissions" canonical ON canonical."name" = aliases."canonical"
ON CONFLICT ("role_id", "permission_id") DO NOTHING;

DELETE FROM "role_permissions" old_grants USING "permissions" old_permission, "permission_aliases" aliases
WHERE old_grants."permission_id" = old_permission."id" AND aliases."legacy" = old_permission."name";
DELETE FROM "permissions" old_permission USING "permission_aliases" aliases WHERE aliases."legacy" = old_permission."name";

CREATE TYPE "event_processing_status" AS ENUM ('pending', 'processing', 'completed', 'failed');
DROP INDEX "domain_events_processed_at_occurred_at_idx";
ALTER TABLE "domain_events" RENAME COLUMN "data" TO "payload";
ALTER TABLE "domain_events" RENAME COLUMN "occurred_at" TO "created_at";
ALTER TABLE "domain_events" RENAME COLUMN "attempts" TO "attempt_count";
ALTER TABLE "domain_events" RENAME COLUMN "error" TO "last_error";
ALTER TABLE "domain_events" ALTER COLUMN "attempt_count" SET DEFAULT 0;
ALTER TABLE "domain_events" ADD COLUMN "status" "event_processing_status" NOT NULL DEFAULT 'pending';
ALTER TABLE "domain_events" ADD COLUMN "next_attempt_at" TIMESTAMP(3);
ALTER TABLE "domain_events" ADD COLUMN "locked_at" TIMESTAMP(3);
UPDATE "domain_events" SET "status" = 'completed' WHERE "processed_at" IS NOT NULL;
UPDATE "domain_events" SET "status" = 'failed', "last_error" = COALESCE("last_error", 'Legacy event has unknown consumer completion state; inspect before replay') WHERE "processed_at" IS NULL;
CREATE INDEX "domain_events_status_next_attempt_at_created_at_idx" ON "domain_events"("status", "next_attempt_at", "created_at");

CREATE TABLE "event_consumer_receipts" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(), "event_id" UUID NOT NULL, "consumer_name" VARCHAR(120) NOT NULL,
  "status" "event_processing_status" NOT NULL DEFAULT 'pending', "attempt_count" INTEGER NOT NULL DEFAULT 0,
  "processed_at" TIMESTAMP(3), "last_error" TEXT, "next_attempt_at" TIMESTAMP(3), "locked_at" TIMESTAMP(3),
  CONSTRAINT "event_consumer_receipts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "event_consumer_receipts_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "domain_events"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "event_consumer_receipts_event_id_consumer_name_key" ON "event_consumer_receipts"("event_id", "consumer_name");
CREATE INDEX "event_consumer_receipts_status_next_attempt_at_idx" ON "event_consumer_receipts"("status", "next_attempt_at");

-- Legacy completed events are already consumed; record that fact to prevent duplicate effects.
INSERT INTO "event_consumer_receipts" ("event_id", "consumer_name", "status", "attempt_count", "processed_at")
SELECT events."id", consumers."consumer_name", 'completed', 1, events."processed_at"
FROM "domain_events" events
CROSS JOIN (VALUES ('audit-log'), ('notification')) AS consumers("consumer_name")
WHERE events."processed_at" IS NOT NULL;
