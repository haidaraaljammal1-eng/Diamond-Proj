-- TARS portal worker persistence (P2)

ALTER TYPE "TarsOperationType" ADD VALUE IF NOT EXISTS 'CANCEL_RENTAL';

CREATE TYPE "TarsPortalSessionStatus" AS ENUM (
  'NOT_CONFIGURED',
  'LOGGED_OUT',
  'LOGGING_IN',
  'WAITING_OTP',
  'ACTIVE',
  'ERROR'
);

CREATE TYPE "TarsPortalKind" AS ENUM ('TARS', 'SALIK');

CREATE TYPE "TarsPortalJobKind" AS ENUM (
  'LOGIN',
  'CREATE_RENTAL',
  'UPDATE_RENTAL',
  'RETURN_RENTAL',
  'SETTLE_RENTAL',
  'CANCEL_RENTAL',
  'RENTER_OTP_REQUEST',
  'RENTER_OTP_VERIFY',
  'PULL_FINES',
  'PULL_SALIK',
  'EGRESS_CHECK'
);

CREATE TYPE "TarsPortalJobStatus" AS ENUM (
  'QUEUED',
  'RUNNING',
  'WAITING_INPUT',
  'WAITING_OTP',
  'SUCCEEDED',
  'FAILED',
  'CANCELLED'
);

CREATE TYPE "TarsFineSyncKind" AS ENUM ('SALIK', 'FINES');

CREATE TABLE "tars_portal_accounts" (
  "id" TEXT NOT NULL,
  "companyId" INTEGER NOT NULL,
  "portal" "TarsPortalKind" NOT NULL,
  "loginUsername" TEXT,
  "secretEncrypted" TEXT,
  "sessionStateEncrypted" TEXT,
  "sessionStatus" "TarsPortalSessionStatus" NOT NULL DEFAULT 'NOT_CONFIGURED',
  "sessionExpiresAt" TIMESTAMP(3),
  "lastLoginAt" TIMESTAMP(3),
  "lastFailureCode" TEXT,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "dryRun" BOOLEAN NOT NULL DEFAULT true,
  "egressConfig" JSONB,
  "leaseOwner" TEXT,
  "leaseExpiresAt" TIMESTAMP(3),
  "loginOtpEncrypted" TEXT,
  "loginOtpExpiresAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "tars_portal_accounts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "tars_portal_jobs" (
  "id" TEXT NOT NULL,
  "companyId" INTEGER NOT NULL,
  "portal" "TarsPortalKind" NOT NULL,
  "kind" "TarsPortalJobKind" NOT NULL,
  "stage" TEXT,
  "status" "TarsPortalJobStatus" NOT NULL DEFAULT 'QUEUED',
  "contractId" TEXT,
  "contractNumber" TEXT,
  "externalRentalDid" TEXT,
  "operationId" TEXT,
  "payload" JSONB NOT NULL,
  "result" JSONB,
  "errorCode" TEXT,
  "attempt" INTEGER NOT NULL DEFAULT 0,
  "maxAttempts" INTEGER NOT NULL DEFAULT 5,
  "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lockedBy" TEXT,
  "lockedAt" TIMESTAMP(3),
  "heartbeatAt" TIMESTAMP(3),
  "evidenceKey" TEXT,
  "dedupeKey" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "tars_portal_jobs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "tars_fine_sync_states" (
  "id" TEXT NOT NULL,
  "companyId" INTEGER NOT NULL,
  "kind" "TarsFineSyncKind" NOT NULL,
  "lastPulledAt" TIMESTAMP(3),
  "lastCursor" TEXT,
  "lastErrorCode" TEXT,
  "lastRowCount" INTEGER,
  "lastUnmatchedCount" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "tars_fine_sync_states_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "tars_portal_accounts_companyId_portal_key" ON "tars_portal_accounts"("companyId", "portal");
CREATE UNIQUE INDEX "tars_portal_jobs_dedupeKey_key" ON "tars_portal_jobs"("dedupeKey");
CREATE INDEX "tars_portal_jobs_status_availableAt_idx" ON "tars_portal_jobs"("status", "availableAt");
CREATE INDEX "tars_portal_jobs_companyId_portal_status_idx" ON "tars_portal_jobs"("companyId", "portal", "status");
CREATE UNIQUE INDEX "tars_fine_sync_states_companyId_kind_key" ON "tars_fine_sync_states"("companyId", "kind");

ALTER TABLE "tars_portal_accounts" ADD CONSTRAINT "tars_portal_accounts_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "operating_companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tars_portal_jobs" ADD CONSTRAINT "tars_portal_jobs_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "operating_companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tars_portal_jobs" ADD CONSTRAINT "tars_portal_jobs_operationId_fkey" FOREIGN KEY ("operationId") REFERENCES "tars_operations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "tars_fine_sync_states" ADD CONSTRAINT "tars_fine_sync_states_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "operating_companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;