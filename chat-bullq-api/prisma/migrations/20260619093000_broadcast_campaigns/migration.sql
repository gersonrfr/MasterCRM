-- CreateEnum
CREATE TYPE "BroadcastCampaignStatus" AS ENUM (
  'DRAFT',
  'QUEUED',
  'RUNNING',
  'COMPLETED',
  'CANCELLED',
  'FAILED'
);

-- CreateEnum
CREATE TYPE "BroadcastRecipientStatus" AS ENUM (
  'PENDING',
  'QUEUED',
  'SENT',
  'DELIVERED',
  'READ',
  'FAILED',
  'SKIPPED'
);

-- CreateTable
CREATE TABLE "broadcast_campaigns" (
  "id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "channel_id" TEXT NOT NULL,
  "template_id" TEXT NOT NULL,
  "template_name" TEXT NOT NULL,
  "template_language" TEXT NOT NULL,
  "template_payload" JSONB NOT NULL,
  "preview_text" TEXT,
  "audience" JSONB NOT NULL DEFAULT '{}',
  "status" "BroadcastCampaignStatus" NOT NULL DEFAULT 'DRAFT',
  "total_count" INTEGER NOT NULL DEFAULT 0,
  "queued_count" INTEGER NOT NULL DEFAULT 0,
  "sent_count" INTEGER NOT NULL DEFAULT 0,
  "failed_count" INTEGER NOT NULL DEFAULT 0,
  "skipped_count" INTEGER NOT NULL DEFAULT 0,
  "created_by_id" TEXT,
  "started_at" TIMESTAMP(3),
  "completed_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "broadcast_campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "broadcast_recipients" (
  "id" TEXT NOT NULL,
  "campaign_id" TEXT NOT NULL,
  "organization_id" TEXT NOT NULL,
  "contact_id" TEXT NOT NULL,
  "contact_channel_id" TEXT NOT NULL,
  "external_contact_id" TEXT NOT NULL,
  "conversation_id" TEXT,
  "message_id" TEXT,
  "status" "BroadcastRecipientStatus" NOT NULL DEFAULT 'PENDING',
  "error_message" TEXT,
  "queued_at" TIMESTAMP(3),
  "sent_at" TIMESTAMP(3),
  "delivered_at" TIMESTAMP(3),
  "read_at" TIMESTAMP(3),
  "failed_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "broadcast_recipients_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_broadcast_campaign_org_status" ON "broadcast_campaigns"("organization_id", "status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_broadcast_campaign_channel" ON "broadcast_campaigns"("channel_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "uq_broadcast_recipient_campaign_contact" ON "broadcast_recipients"("campaign_id", "contact_id");

-- CreateIndex
CREATE INDEX "idx_broadcast_recipient_campaign_status" ON "broadcast_recipients"("campaign_id", "status");

-- CreateIndex
CREATE INDEX "idx_broadcast_recipient_org_contact" ON "broadcast_recipients"("organization_id", "contact_id");

-- CreateIndex
CREATE INDEX "idx_broadcast_recipient_message" ON "broadcast_recipients"("message_id");

-- AddForeignKey
ALTER TABLE "broadcast_recipients"
  ADD CONSTRAINT "broadcast_recipients_campaign_id_fkey"
  FOREIGN KEY ("campaign_id") REFERENCES "broadcast_campaigns"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
