ALTER TABLE "contracts" ADD COLUMN "manualTarsReference" TEXT,
  ADD COLUMN "manualTarsRecordedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "contracts_company_manual_tars_ref_key"
  ON "contracts"("companyId", "manualTarsReference");
