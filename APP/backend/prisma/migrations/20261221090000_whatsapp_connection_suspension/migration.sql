-- Durable local suspension, separate from provider session health.
ALTER TABLE "whatsapp_connections"
  ADD COLUMN "webhookVerifiedAt" TIMESTAMP(3),
  ADD COLUMN "suspendedAt" TIMESTAMP(3),
  ADD COLUMN "suspendedReason" TEXT,
  ADD COLUMN "suspendedByUserId" INTEGER;

-- Earlier releases marked an unfinished Whapi replacement as providerSessionStatus = STANDBY,
-- which the next health refresh overwrote. Carry those rows into the durable column.
UPDATE "whatsapp_connections"
SET "suspendedAt" = COALESCE("providerSessionCheckedAt", CURRENT_TIMESTAMP),
    "suspendedReason" = 'REPLACEMENT_INCOMPLETE'
WHERE "provider" = 'WHAPI'
  AND "providerSessionStatus" = 'STANDBY'
  AND "status" <> 'DISCONNECTED';

-- Webhooks already marked ACTIVE were verified when they were activated.
UPDATE "whatsapp_connections"
SET "webhookVerifiedAt" = COALESCE("lastValidatedAt", "connectedAt", "updatedAt")
WHERE "webhookStatus" = 'ACTIVE';
