-- Phase 15D: durable canonical-event to liability promotion.
-- Additive only. No historical backfill and no customer charges in this migration.

CREATE TYPE "SalikAttachStatus" AS ENUM ('UNATTACHED', 'ATTACHED', 'SKIPPED', 'BLOCKED', 'DEFERRED');

ALTER TABLE "salik_canonical_events"
  ADD COLUMN "occurrencePrecision" TEXT NOT NULL DEFAULT 'TIMESTAMP',
  ADD COLUMN "liabilityId" TEXT,
  ADD COLUMN "attachStatus" "SalikAttachStatus" NOT NULL DEFAULT 'UNATTACHED';

CREATE UNIQUE INDEX "salik_canonical_events_liabilityId_key" ON "salik_canonical_events"("liabilityId");
CREATE INDEX "salik_canonical_events_eligibility_attachStatus_idx" ON "salik_canonical_events"("eligibility", "attachStatus");
CREATE INDEX "salik_canonical_events_accountId_attachStatus_idx" ON "salik_canonical_events"("accountId", "attachStatus");
CREATE INDEX "salik_canonical_events_attachStatus_occurredAt_idx" ON "salik_canonical_events"("attachStatus", "occurredAt");
