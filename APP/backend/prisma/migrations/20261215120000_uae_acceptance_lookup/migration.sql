ALTER TYPE "TarsPortalJobKind" ADD VALUE IF NOT EXISTS 'LOOKUP_AGREEMENT';

CREATE TABLE "tars_uae_acceptance_grants" (
  "id" TEXT NOT NULL,
  "companyId" INTEGER NOT NULL,
  "deviceId" UUID NOT NULL,
  "origin" TEXT NOT NULL,
  "profileHash" TEXT NOT NULL,
  "purpose" TEXT NOT NULL,
  "operations" TEXT[] NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "tars_uae_acceptance_grants_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "tars_uae_acceptance_grants_companyId_deviceId_revokedAt_expiresAt_idx"
  ON "tars_uae_acceptance_grants"("companyId", "deviceId", "revokedAt", "expiresAt");

ALTER TABLE "tars_uae_acceptance_grants"
  ADD CONSTRAINT "tars_uae_acceptance_grants_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "operating_companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;