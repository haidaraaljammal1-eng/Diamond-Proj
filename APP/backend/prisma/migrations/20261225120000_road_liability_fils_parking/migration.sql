-- Phase 15B: exact fils for the road-liability financial path, plus SALIK_PARKING.
-- Additive and non-destructive. Historical whole-AED values convert once (* 100).
-- Fields already stored as fils are not present before this migration.
-- Rollback: divide the same columns by 100 only if every converted value is
-- divisible by 100 (no fractional fils were written after deploy). Enum values
-- added below cannot be removed safely while rows reference them.

ALTER TYPE "RoadLiabilityType" ADD VALUE IF NOT EXISTS 'SALIK_PARKING';
ALTER TYPE "ContractReconciliationLineType" ADD VALUE IF NOT EXISTS 'SALIK_PARKING';
ALTER TYPE "InvoiceLineType" ADD VALUE IF NOT EXISTS 'ROAD_LIABILITY_PARKING';

DO $$
DECLARE
  overflow_count integer;
BEGIN
  SELECT COUNT(*) INTO overflow_count FROM (
    SELECT amount FROM road_liability_observations WHERE amount IS NOT NULL AND (amount < 0 OR amount > 21474836)
    UNION ALL
    SELECT amount FROM road_liabilities WHERE amount IS NOT NULL AND (amount < 0 OR amount > 21474836)
    UNION ALL
    SELECT "officialAmountSnapshot" FROM road_liability_customer_charges WHERE "officialAmountSnapshot" < 0 OR "officialAmountSnapshot" > 21474836
    UNION ALL
    SELECT "customerChargeAmount" FROM road_liability_customer_charges WHERE "customerChargeAmount" < 0 OR "customerChargeAmount" > 21474836
    UNION ALL
    SELECT "adjustmentAmount" FROM road_liability_customer_charges WHERE "adjustmentAmount" < 0 OR "adjustmentAmount" > 21474836
    UNION ALL
    SELECT amount FROM contract_post_close_receivables WHERE amount < 0 OR amount > 21474836
    UNION ALL
    SELECT amount FROM contract_reconciliation_lines WHERE amount < 0 OR amount > 21474836
    UNION ALL
    SELECT "officialAmountSnapshot" FROM contract_reconciliation_lines WHERE "officialAmountSnapshot" IS NOT NULL AND ("officialAmountSnapshot" < 0 OR "officialAmountSnapshot" > 21474836)
    UNION ALL
    SELECT "adjustmentAmount" FROM contract_reconciliation_lines WHERE "adjustmentAmount" IS NOT NULL AND ("adjustmentAmount" < 0 OR "adjustmentAmount" > 21474836)
    UNION ALL
    SELECT "chargesTotal" FROM contract_reconciliations WHERE "chargesTotal" < 0 OR "chargesTotal" > 21474836
    UNION ALL
    SELECT "finalAmount" FROM contract_reconciliations WHERE "finalAmount" < 0 OR "finalAmount" > 21474836
    UNION ALL
    SELECT "depositAmount" FROM contract_reconciliations WHERE "depositAmount" < 0 OR "depositAmount" > 21474836
    UNION ALL
    SELECT deductions FROM contract_reconciliations WHERE deductions < 0 OR deductions > 21474836
    UNION ALL
    SELECT amount FROM contract_payments WHERE purpose IN ('RECONCILIATION', 'ROAD_LIABILITY', 'POST_CLOSE_RECEIVABLE') AND (amount < 0 OR amount > 21474836)
    UNION ALL
    SELECT amount FROM contract_payment_attempts WHERE purpose IN ('RECONCILIATION', 'ROAD_LIABILITY', 'POST_CLOSE_RECEIVABLE') AND (amount < 0 OR amount > 21474836)
    UNION ALL
    SELECT amount FROM contract_payment_off_session_attempts WHERE amount < 0 OR amount > 21474836
    UNION ALL
    SELECT amount FROM contract_payment_allocations WHERE amount < 0 OR amount > 21474836
    UNION ALL
    SELECT amount FROM invoice_lines WHERE amount < 0 OR amount > 21474836
    UNION ALL
    SELECT "unitRate" FROM invoice_lines WHERE "unitRate" < 0 OR "unitRate" > 21474836
    UNION ALL
    SELECT "subtotalAmount" FROM invoices WHERE "subtotalAmount" < 0 OR "subtotalAmount" > 21474836
    UNION ALL
    SELECT "totalAmount" FROM invoices WHERE "totalAmount" < 0 OR "totalAmount" > 21474836
    UNION ALL
    SELECT "balanceDueSnapshot" FROM invoices WHERE "balanceDueSnapshot" < 0 OR "balanceDueSnapshot" > 21474836
    UNION ALL
    SELECT amount FROM financial_ledger_entries WHERE amount < 0 OR amount > 21474836
    UNION ALL
    SELECT "dailyRate" FROM archive_rows WHERE "dailyRate" IS NOT NULL AND ("dailyRate" < 0 OR "dailyRate" > 21474836)
    UNION ALL
    SELECT "rentalTotal" FROM archive_rows WHERE "rentalTotal" IS NOT NULL AND ("rentalTotal" < 0 OR "rentalTotal" > 21474836)
    UNION ALL
    SELECT salik FROM archive_rows WHERE salik IS NOT NULL AND (salik < 0 OR salik > 21474836)
    UNION ALL
    SELECT parking FROM archive_rows WHERE parking IS NOT NULL AND (parking < 0 OR parking > 21474836)
    UNION ALL
    SELECT fuel FROM archive_rows WHERE fuel IS NOT NULL AND (fuel < 0 OR fuel > 21474836)
    UNION ALL
    SELECT "blackPoints" FROM archive_rows WHERE "blackPoints" IS NOT NULL AND ("blackPoints" < 0 OR "blackPoints" > 21474836)
    UNION ALL
    SELECT fines FROM archive_rows WHERE fines IS NOT NULL AND (fines < 0 OR fines > 21474836)
    UNION ALL
    SELECT total FROM archive_rows WHERE total IS NOT NULL AND (total < 0 OR total > 21474836)
    UNION ALL
    SELECT cash FROM archive_rows WHERE cash IS NOT NULL AND (cash < 0 OR cash > 21474836)
    UNION ALL
    SELECT visa FROM archive_rows WHERE visa IS NOT NULL AND (visa < 0 OR visa > 21474836)
    UNION ALL
    SELECT transfer FROM archive_rows WHERE transfer IS NOT NULL AND (transfer < 0 OR transfer > 21474836)
    UNION ALL
    SELECT remaining FROM archive_rows WHERE remaining IS NOT NULL AND (remaining < 0 OR remaining > 21474836)
  ) overflow_rows;

  IF overflow_count > 0 THEN
    RAISE EXCEPTION 'Phase 15B fils conversion overflow: % historical amount(s) exceed integer fils range', overflow_count;
  END IF;
END $$;

UPDATE road_liability_observations SET amount = amount * 100 WHERE amount IS NOT NULL;
UPDATE road_liabilities SET amount = amount * 100 WHERE amount IS NOT NULL;

UPDATE road_liability_customer_charges
SET
  "officialAmountSnapshot" = "officialAmountSnapshot" * 100,
  "customerChargeAmount" = "customerChargeAmount" * 100,
  "adjustmentAmount" = "adjustmentAmount" * 100;

UPDATE contract_post_close_receivables SET amount = amount * 100;

UPDATE contract_reconciliation_lines
SET
  amount = amount * 100,
  "officialAmountSnapshot" = CASE WHEN "officialAmountSnapshot" IS NULL THEN NULL ELSE "officialAmountSnapshot" * 100 END,
  "adjustmentAmount" = CASE WHEN "adjustmentAmount" IS NULL THEN NULL ELSE "adjustmentAmount" * 100 END;

UPDATE contract_reconciliations
SET
  "chargesTotal" = "chargesTotal" * 100,
  "finalAmount" = "finalAmount" * 100,
  "depositAmount" = "depositAmount" * 100,
  deductions = deductions * 100;

-- Rental and renewal payments stay whole AED. Road/recon/post-close payments become fils.
UPDATE contract_payments
SET amount = amount * 100
WHERE purpose IN ('RECONCILIATION', 'ROAD_LIABILITY', 'POST_CLOSE_RECEIVABLE');

UPDATE contract_payment_attempts
SET amount = amount * 100
WHERE purpose IN ('RECONCILIATION', 'ROAD_LIABILITY', 'POST_CLOSE_RECEIVABLE');

UPDATE contract_payment_off_session_attempts SET amount = amount * 100;

-- Final-settlement allocations become fils, including renewal slices paid on a recon payment.
UPDATE contract_payment_allocations SET amount = amount * 100;

UPDATE invoice_lines SET amount = amount * 100, "unitRate" = "unitRate" * 100;
UPDATE invoices
SET
  "subtotalAmount" = "subtotalAmount" * 100,
  "totalAmount" = "totalAmount" * 100,
  "balanceDueSnapshot" = "balanceDueSnapshot" * 100;

UPDATE financial_ledger_entries SET amount = amount * 100;

-- Archive AED money columns become fils. `dollar` stays whole USD.
UPDATE archive_rows
SET
  "dailyRate" = CASE WHEN "dailyRate" IS NULL THEN NULL ELSE "dailyRate" * 100 END,
  "rentalTotal" = CASE WHEN "rentalTotal" IS NULL THEN NULL ELSE "rentalTotal" * 100 END,
  salik = CASE WHEN salik IS NULL THEN NULL ELSE salik * 100 END,
  parking = CASE WHEN parking IS NULL THEN NULL ELSE parking * 100 END,
  fuel = CASE WHEN fuel IS NULL THEN NULL ELSE fuel * 100 END,
  "blackPoints" = CASE WHEN "blackPoints" IS NULL THEN NULL ELSE "blackPoints" * 100 END,
  fines = CASE WHEN fines IS NULL THEN NULL ELSE fines * 100 END,
  total = CASE WHEN total IS NULL THEN NULL ELSE total * 100 END,
  cash = CASE WHEN cash IS NULL THEN NULL ELSE cash * 100 END,
  visa = CASE WHEN visa IS NULL THEN NULL ELSE visa * 100 END,
  transfer = CASE WHEN transfer IS NULL THEN NULL ELSE transfer * 100 END,
  remaining = CASE WHEN remaining IS NULL THEN NULL ELSE remaining * 100 END;
