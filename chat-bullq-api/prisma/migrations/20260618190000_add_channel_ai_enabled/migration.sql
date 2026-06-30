-- Repair schema drift: Channel.aiEnabled exists in Prisma schema and is used by
-- the API, but older databases may not have the backing column.
ALTER TABLE "channels"
ADD COLUMN IF NOT EXISTS "ai_enabled" BOOLEAN;
