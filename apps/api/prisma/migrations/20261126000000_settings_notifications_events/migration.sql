CREATE TYPE "NotificationChannel" AS ENUM ('IN_APP', 'EMAIL', 'PUSH', 'SMS', 'WEBHOOK');

CREATE TABLE "general_settings" (
  "id" INTEGER NOT NULL DEFAULT 1, "site_title_en" VARCHAR(120) NOT NULL DEFAULT 'Mutho News', "site_title_bn" VARCHAR(120) NOT NULL DEFAULT 'মুঠো নিউজ',
  "site_tagline_en" VARCHAR(2000) NOT NULL DEFAULT 'News and perspectives', "site_tagline_bn" VARCHAR(2000) NOT NULL DEFAULT 'সংবাদ ও দৃষ্টিভঙ্গি',
  "site_logo" VARCHAR(2048) NOT NULL DEFAULT '', "favicon" VARCHAR(2048) NOT NULL DEFAULT '', "contact_email" VARCHAR(320) NOT NULL DEFAULT '',
  "contact_phone" VARCHAR(40) NOT NULL DEFAULT '', "office_address_en" VARCHAR(2000) NOT NULL DEFAULT '', "office_address_bn" VARCHAR(2000) NOT NULL DEFAULT '',
  "updated_at" TIMESTAMP(3) NOT NULL, CONSTRAINT "general_settings_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "branding_settings" (
  "id" INTEGER NOT NULL DEFAULT 1, "primary_logo" VARCHAR(2048) NOT NULL DEFAULT '', "secondary_logo" VARCHAR(2048) NOT NULL DEFAULT '',
  "dark_mode_logo" VARCHAR(2048) NOT NULL DEFAULT '', "apple_touch_icon" VARCHAR(2048) NOT NULL DEFAULT '', "default_social_share_image" VARCHAR(2048) NOT NULL DEFAULT '',
  "updated_at" TIMESTAMP(3) NOT NULL, CONSTRAINT "branding_settings_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "localization_settings" (
  "id" INTEGER NOT NULL DEFAULT 1, "default_language" VARCHAR(5) NOT NULL DEFAULT 'en', "supported_languages" TEXT[] NOT NULL DEFAULT ARRAY['en','bn']::TEXT[],
  "timezone" VARCHAR(100) NOT NULL DEFAULT 'Asia/Dhaka', "date_format" VARCHAR(40) NOT NULL DEFAULT 'yyyy-MM-dd', "time_format" VARCHAR(4) NOT NULL DEFAULT '24h',
  "updated_at" TIMESTAMP(3) NOT NULL, CONSTRAINT "localization_settings_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "seo_settings" (
  "id" INTEGER NOT NULL DEFAULT 1, "default_meta_title_en" VARCHAR(300) NOT NULL DEFAULT 'Mutho News', "default_meta_title_bn" VARCHAR(300) NOT NULL DEFAULT 'মুঠো নিউজ',
  "default_meta_description_en" VARCHAR(2000) NOT NULL DEFAULT 'News and perspectives.', "default_meta_description_bn" VARCHAR(2000) NOT NULL DEFAULT 'সংবাদ ও দৃষ্টিভঙ্গি।',
  "default_open_graph_image" VARCHAR(2048) NOT NULL DEFAULT '', "default_twitter_card_image" VARCHAR(2048) NOT NULL DEFAULT '', "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "seo_settings_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "publishing_settings" (
  "id" INTEGER NOT NULL DEFAULT 1, "default_article_status" VARCHAR(20) NOT NULL DEFAULT 'DRAFT', "require_editorial_review" BOOLEAN NOT NULL DEFAULT true,
  "allow_scheduled_publishing" BOOLEAN NOT NULL DEFAULT true, "auto_save_interval" INTEGER NOT NULL DEFAULT 30, "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "publishing_settings_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "media_settings" (
  "id" INTEGER NOT NULL DEFAULT 1, "maximum_upload_size" INTEGER NOT NULL DEFAULT 20,
  "allowed_image_types" TEXT[] NOT NULL DEFAULT ARRAY['image/jpeg','image/png','image/webp']::TEXT[], "allowed_file_types" TEXT[] NOT NULL DEFAULT ARRAY['application/pdf']::TEXT[],
  "automatic_image_optimization" BOOLEAN NOT NULL DEFAULT true, "automatic_webp_generation" BOOLEAN NOT NULL DEFAULT true, "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "media_settings_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "thumbnail_sizes" (
  "id" SERIAL NOT NULL, "settings_id" INTEGER NOT NULL DEFAULT 1, "name" VARCHAR(40) NOT NULL, "width" INTEGER NOT NULL, "height" INTEGER NOT NULL,
  CONSTRAINT "thumbnail_sizes_pkey" PRIMARY KEY ("id"), CONSTRAINT "thumbnail_sizes_settings_id_fkey" FOREIGN KEY ("settings_id") REFERENCES "media_settings"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "thumbnail_sizes_settings_id_name_key" ON "thumbnail_sizes"("settings_id", "name");
CREATE TABLE "security_settings" (
  "id" INTEGER NOT NULL DEFAULT 1, "session_lifetime" INTEGER NOT NULL DEFAULT 1440, "maximum_failed_login_attempts" INTEGER NOT NULL DEFAULT 5,
  "minimum_password_length" INTEGER NOT NULL DEFAULT 12, "require_password_uppercase" BOOLEAN NOT NULL DEFAULT true, "require_password_number" BOOLEAN NOT NULL DEFAULT true,
  "require_password_symbol" BOOLEAN NOT NULL DEFAULT false, "password_expiry" INTEGER, "force_https" BOOLEAN NOT NULL DEFAULT true,
  "trusted_proxy_configuration" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[], "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "security_settings_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "notification_settings" (
  "id" INTEGER NOT NULL DEFAULT 1, "default_email_notifications_enabled" BOOLEAN NOT NULL DEFAULT true,
  "default_in_app_notifications_enabled" BOOLEAN NOT NULL DEFAULT true, "notification_retention_period" INTEGER NOT NULL DEFAULT 90,
  "updated_at" TIMESTAMP(3) NOT NULL, CONSTRAINT "notification_settings_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "audit_settings" (
  "id" INTEGER NOT NULL DEFAULT 1, "audit_retention_period" INTEGER NOT NULL DEFAULT 365, "enable_audit_export" BOOLEAN NOT NULL DEFAULT true,
  "updated_at" TIMESTAMP(3) NOT NULL, CONSTRAINT "audit_settings_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "api_settings" (
  "id" INTEGER NOT NULL DEFAULT 1, "public_api_enabled" BOOLEAN NOT NULL DEFAULT true, "rate_limit_window_seconds" INTEGER NOT NULL DEFAULT 60,
  "rate_limit_max_requests" INTEGER NOT NULL DEFAULT 120, "cors_origins" TEXT[] NOT NULL DEFAULT ARRAY['http://localhost:4321','https://muthonews.com','https://newsroom.muthonews.com']::TEXT[],
  "updated_at" TIMESTAMP(3) NOT NULL, CONSTRAINT "api_settings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "notification_templates" (
  "id" UUID NOT NULL, "type" VARCHAR(160) NOT NULL, "title_en" VARCHAR(300) NOT NULL,
  "body_en" TEXT NOT NULL, "title_bn" VARCHAR(300) NOT NULL, "body_bn" TEXT NOT NULL,
  "variables" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[], "channels" "NotificationChannel"[] NOT NULL DEFAULT ARRAY['IN_APP']::"NotificationChannel"[],
  "mandatory" BOOLEAN NOT NULL DEFAULT false, "enabled" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "notification_templates_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "notification_templates_type_key" ON "notification_templates"("type");

CREATE TABLE "notifications" (
  "id" UUID NOT NULL, "type" VARCHAR(160) NOT NULL, "template_id" UUID,
  "payload" JSONB NOT NULL DEFAULT '{}', "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "notifications_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "notifications_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "notification_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "notifications_type_created_at_idx" ON "notifications"("type", "created_at");

CREATE TABLE "notification_recipients" (
  "notification_id" UUID NOT NULL, "user_id" UUID NOT NULL, "channel" "NotificationChannel" NOT NULL,
  "delivered_at" TIMESTAMP(3), "read_at" TIMESTAMP(3), "error" TEXT,
  CONSTRAINT "notification_recipients_pkey" PRIMARY KEY ("notification_id", "user_id", "channel"),
  CONSTRAINT "notification_recipients_notification_id_fkey" FOREIGN KEY ("notification_id") REFERENCES "notifications"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "notification_recipients_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "notification_recipients_user_id_read_at_notification_id_idx" ON "notification_recipients"("user_id", "read_at", "notification_id");

CREATE TABLE "notification_preferences" (
  "user_id" UUID NOT NULL, "in_app" BOOLEAN NOT NULL DEFAULT true, "email" BOOLEAN NOT NULL DEFAULT true,
  "push" BOOLEAN NOT NULL DEFAULT false, "sms" BOOLEAN NOT NULL DEFAULT false, "webhook" BOOLEAN NOT NULL DEFAULT false,
  "disabled_types" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[], "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("user_id"),
  CONSTRAINT "notification_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "domain_events" (
  "id" UUID NOT NULL, "type" VARCHAR(160) NOT NULL, "data" JSONB NOT NULL, "actor_id" UUID,
  "occurred_at" TIMESTAMP(3) NOT NULL, "processed_at" TIMESTAMP(3), "error" TEXT, "attempts" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "domain_events_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "domain_events_processed_at_occurred_at_idx" ON "domain_events"("processed_at", "occurred_at");
