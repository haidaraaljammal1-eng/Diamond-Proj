-- Phase 15C: verified Salik snapshot ingest, canonical identity, attribution,
-- and eligibility. No customer charges, reconciliation attachment, or ledger.

CREATE TYPE "SalikCanonicalKind" AS ENUM ('TOLL', 'PARKING');
CREATE TYPE "SalikFinancialFeed" AS ENUM ('TRIPS', 'PENDING', 'PARKING');
CREATE TYPE "SalikEligibilityStatus" AS ENUM (
  'INFORMATIONAL_ZERO',
  'MISSING_AMOUNT',
  'NO_EFFECTIVE_TIMESTAMP',
  'BEFORE_EFFECTIVE',
  'REVIEW',
  'ELIGIBLE_FOR_15D'
);
CREATE TYPE "SalikIngestRunStatus" AS ENUM ('STARTED', 'COMPLETED', 'REJECTED');

CREATE TABLE "salik_financial_policies" (
  "companyId" INTEGER NOT NULL,
  "financialEffectiveAt" TIMESTAMP(3),
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "salik_financial_policies_pkey" PRIMARY KEY ("companyId")
);

CREATE TABLE "salik_canonical_events" (
  "id" TEXT NOT NULL,
  "companyId" INTEGER NOT NULL,
  "accountId" TEXT NOT NULL,
  "kind" "SalikCanonicalKind" NOT NULL,
  "officialRef" TEXT NOT NULL,
  "identityKey" TEXT NOT NULL,
  "occurredAt" TIMESTAMP(3) NOT NULL,
  "occurredEndAt" TIMESTAMP(3),
  "amountFils" INTEGER,
  "officePaidFils" INTEGER,
  "officeDueFils" INTEGER,
  "plateNumberNormalized" TEXT,
  "vehicleId" INTEGER,
  "attributionStatus" TEXT NOT NULL,
  "attributedContractId" TEXT,
  "eligibility" "SalikEligibilityStatus" NOT NULL,
  "pendingSeen" BOOLEAN NOT NULL DEFAULT false,
  "postedSeen" BOOLEAN NOT NULL DEFAULT false,
  "lastFeed" "SalikFinancialFeed" NOT NULL,
  "observationId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "salik_canonical_events_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "salik_feed_appearances" (
  "id" TEXT NOT NULL,
  "canonicalEventId" TEXT NOT NULL,
  "companyId" INTEGER NOT NULL,
  "accountId" TEXT NOT NULL,
  "feed" "SalikFinancialFeed" NOT NULL,
  "officialRef" TEXT NOT NULL,
  "runId" TEXT NOT NULL,
  "checkedAt" TIMESTAMP(3) NOT NULL,
  "amountFils" INTEGER,
  "dueFils" INTEGER,
  "paidFils" INTEGER,
  "occurredAt" TIMESTAMP(3) NOT NULL,
  "plateNumber" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "salik_feed_appearances_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "salik_ingest_runs" (
  "id" TEXT NOT NULL,
  "accountId" TEXT NOT NULL,
  "companyId" INTEGER NOT NULL,
  "runId" TEXT NOT NULL,
  "status" "SalikIngestRunStatus" NOT NULL,
  "dryRun" BOOLEAN NOT NULL,
  "ingestedFeeds" TEXT[],
  "skippedFeeds" TEXT[],
  "createdCount" INTEGER NOT NULL DEFAULT 0,
  "updatedCount" INTEGER NOT NULL DEFAULT 0,
  "exceptionCount" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMP(3),
  CONSTRAINT "salik_ingest_runs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "salik_import_cursors" (
  "accountId" TEXT NOT NULL,
  "feed" "SalikFinancialFeed" NOT NULL,
  "lastSuccessfulRunId" TEXT NOT NULL,
  "lastCheckedAt" TIMESTAMP(3) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "salik_import_cursors_pkey" PRIMARY KEY ("accountId", "feed")
);

CREATE TABLE "salik_ingest_exceptions" (
  "id" TEXT NOT NULL,
  "companyId" INTEGER NOT NULL,
  "accountId" TEXT NOT NULL,
  "canonicalEventId" TEXT,
  "reason" TEXT NOT NULL,
  "feed" "SalikFinancialFeed",
  "officialRef" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "salik_ingest_exceptions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "salik_canonical_events_identityKey_key" ON "salik_canonical_events"("identityKey");
CREATE UNIQUE INDEX "salik_canonical_events_accountId_kind_officialRef_key" ON "salik_canonical_events"("accountId", "kind", "officialRef");
CREATE UNIQUE INDEX "salik_canonical_events_observationId_key" ON "salik_canonical_events"("observationId");
CREATE INDEX "salik_canonical_events_companyId_occurredAt_idx" ON "salik_canonical_events"("companyId", "occurredAt");
CREATE INDEX "salik_canonical_events_accountId_officialRef_idx" ON "salik_canonical_events"("accountId", "officialRef");
CREATE INDEX "salik_canonical_events_vehicleId_occurredAt_idx" ON "salik_canonical_events"("vehicleId", "occurredAt");
CREATE INDEX "salik_canonical_events_eligibility_idx" ON "salik_canonical_events"("eligibility");

CREATE UNIQUE INDEX "salik_feed_appearances_accountId_feed_officialRef_runId_key" ON "salik_feed_appearances"("accountId", "feed", "officialRef", "runId");
CREATE INDEX "salik_feed_appearances_canonicalEventId_idx" ON "salik_feed_appearances"("canonicalEventId");
CREATE INDEX "salik_feed_appearances_runId_idx" ON "salik_feed_appearances"("runId");

CREATE UNIQUE INDEX "salik_ingest_runs_runId_key" ON "salik_ingest_runs"("runId");
CREATE INDEX "salik_ingest_runs_accountId_createdAt_idx" ON "salik_ingest_runs"("accountId", "createdAt");

CREATE INDEX "salik_ingest_exceptions_companyId_createdAt_idx" ON "salik_ingest_exceptions"("companyId", "createdAt");
CREATE INDEX "salik_ingest_exceptions_accountId_reason_idx" ON "salik_ingest_exceptions"("accountId", "reason");

ALTER TABLE "salik_feed_appearances"
  ADD CONSTRAINT "salik_feed_appearances_canonicalEventId_fkey"
  FOREIGN KEY ("canonicalEventId") REFERENCES "salik_canonical_events"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "salik_ingest_exceptions"
  ADD CONSTRAINT "salik_ingest_exceptions_canonicalEventId_fkey"
  FOREIGN KEY ("canonicalEventId") REFERENCES "salik_canonical_events"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
