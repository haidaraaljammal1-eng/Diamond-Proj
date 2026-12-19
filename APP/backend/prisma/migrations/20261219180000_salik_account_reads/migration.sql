CREATE TABLE "salik_account_reads" (
  "accountId" TEXT PRIMARY KEY REFERENCES "tars_portal_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "grantKey" TEXT NOT NULL, "dryRun" BOOLEAN NOT NULL DEFAULT TRUE, "slot" INTEGER NOT NULL, "runId" TEXT NOT NULL,
  "worker" TEXT NOT NULL, "expiresAt" TIMESTAMP(3) NOT NULL,
  "status" TEXT NOT NULL, "snapshot" JSONB NOT NULL, "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE UNIQUE INDEX "salik_account_reads_runId_key" ON "salik_account_reads"("runId");
CREATE TABLE "salik_notice_keys" (
  "accountId" TEXT NOT NULL REFERENCES "salik_account_reads"("accountId") ON DELETE CASCADE ON UPDATE CASCADE,
  "source" TEXT NOT NULL, "reference" TEXT NOT NULL,
  PRIMARY KEY ("accountId","source","reference")
);
