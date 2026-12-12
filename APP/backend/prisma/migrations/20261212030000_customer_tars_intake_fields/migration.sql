-- TARS renter-intake fields on the customer: gender, structured address parts,
-- customer-level passport metadata fallback, and the stored renter category
-- (derived at public form submit; staff-overridable via the customers API).
ALTER TABLE "customers" ADD COLUMN "gender" TEXT;
ALTER TABLE "customers" ADD COLUMN "passportIssueDate" TIMESTAMP(3);
ALTER TABLE "customers" ADD COLUMN "passportExpiryDate" TIMESTAMP(3);
ALTER TABLE "customers" ADD COLUMN "passportIssuingCountry" TEXT;
ALTER TABLE "customers" ADD COLUMN "city" TEXT;
ALTER TABLE "customers" ADD COLUMN "region" TEXT;
ALTER TABLE "customers" ADD COLUMN "country" TEXT;
ALTER TABLE "customers" ADD COLUMN "renterCategory" TEXT;
