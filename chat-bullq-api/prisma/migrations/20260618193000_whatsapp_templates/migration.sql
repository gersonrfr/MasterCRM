-- WhatsApp Official / Meta template catalog

CREATE TYPE "WhatsAppTemplateStatus" AS ENUM (
  'PENDING',
  'APPROVED',
  'REJECTED',
  'PAUSED',
  'DISABLED',
  'IN_APPEAL',
  'PENDING_DELETION',
  'DELETED',
  'UNKNOWN'
);

CREATE TYPE "WhatsAppTemplateCategory" AS ENUM (
  'MARKETING',
  'UTILITY',
  'AUTHENTICATION',
  'UNKNOWN'
);

CREATE TABLE "whatsapp_templates" (
  "id"                   TEXT NOT NULL,
  "organization_id"      TEXT NOT NULL,
  "channel_id"           TEXT NOT NULL,
  "provider_template_id" TEXT,
  "name"                 TEXT NOT NULL,
  "language"             TEXT NOT NULL,
  "category"             "WhatsAppTemplateCategory" NOT NULL DEFAULT 'UNKNOWN',
  "status"               "WhatsAppTemplateStatus" NOT NULL DEFAULT 'UNKNOWN',
  "parameter_format"     TEXT,
  "components"           JSONB NOT NULL DEFAULT '[]',
  "rejection_reason"     TEXT,
  "quality_score"        JSONB,
  "raw_payload"          JSONB NOT NULL DEFAULT '{}',
  "last_synced_at"       TIMESTAMP(3),
  "created_at"           TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at"           TIMESTAMP(3) NOT NULL,

  CONSTRAINT "whatsapp_templates_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "uq_whatsapp_template_channel_name_language"
  ON "whatsapp_templates"("channel_id", "name", "language");

CREATE INDEX "idx_whatsapp_template_org_status"
  ON "whatsapp_templates"("organization_id", "status");

CREATE INDEX "idx_whatsapp_template_channel_status"
  ON "whatsapp_templates"("channel_id", "status");

ALTER TABLE "whatsapp_templates"
  ADD CONSTRAINT "whatsapp_templates_organization_id_fkey"
  FOREIGN KEY ("organization_id") REFERENCES "organizations"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "whatsapp_templates"
  ADD CONSTRAINT "whatsapp_templates_channel_id_fkey"
  FOREIGN KEY ("channel_id") REFERENCES "channels"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
