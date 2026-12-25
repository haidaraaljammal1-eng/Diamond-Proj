import { test } from "node:test";
import assert from "node:assert/strict";
import type { ArchiveRow, ContractPayment } from "@prisma/client";
import {
  buildSyncArchiveRowUpdate,
  paymentLedgerAfterPatch,
} from "src/modules/archive/archive-manual-overrides";
import {
  computeArchiveCashVisa,
  reconciliationSettlementMethod,
} from "src/modules/archive/archive-payment-allocation";

const basePayment: ContractPayment = {
  id: "p1",
  contractId: "c1",
  purpose: "RENTAL",
  targetId: "c1",
  amount: 690,
  currency: "AED",
  method: "CASH",
  status: "CONFIRMED",
  externalReference: null,
  provider: null,
  providerReference: null,
  providerStatus: null,
  checkoutUrl: null,
  checkoutExpiresAt: null,
  processingStartedAt: null,
  confirmedAt: new Date("2026-01-01"),
  failedAt: null,
  statusTokenHash: null,
  statusTokenExpiresAt: null,
  savePaymentMethodForFutureUse: false,
  futureUseConsentAt: null,
  futureUseConsentVersion: null,
  futureUseConsentLocale: null,
  createdAt: new Date(),
  createdByUserId: null,
};

function recon(method: "CASH" | "CARD", amount = 1): ContractPayment {
  return {
    ...basePayment,
    id: `recon-${method}`,
    purpose: "RECONCILIATION",
    amount,
    method,
    confirmedAt: new Date("2026-01-02"),
  };
}

test("A — rental CASH + recon CASH + total 300 → cash 990", () => {
  const payments = [basePayment, recon("CASH")];
  assert.deepEqual(
    computeArchiveCashVisa(payments, {
      effectiveRentalTotal: 69000,
      extrasTotal: 30000,
    }),
    { cash: 99000, visa: 0 },
  );
});

test("B — salik +50 → total 350 → cash 1040", () => {
  const payments = [basePayment, recon("CASH")];
  assert.deepEqual(
    computeArchiveCashVisa(payments, {
      effectiveRentalTotal: 69000,
      extrasTotal: 35000,
    }),
    { cash: 104000, visa: 0 },
  );
});

test("C — rental CASH + recon CARD + total 350", () => {
  const rental = { ...basePayment, method: "CASH" as const };
  const payments = [rental, recon("CARD")];
  assert.deepEqual(
    computeArchiveCashVisa(payments, {
      effectiveRentalTotal: 69000,
      extrasTotal: 35000,
    }),
    { cash: 69000, visa: 35000 },
  );
});

test("D — rental CARD + recon CASH + total 300", () => {
  const rental = { ...basePayment, method: "CARD" as const };
  const payments = [rental, recon("CASH")];
  assert.deepEqual(
    computeArchiveCashVisa(payments, {
      effectiveRentalTotal: 69000,
      extrasTotal: 30000,
    }),
    { cash: 30000, visa: 69000 },
  );
});

test("E — both CARD → visa 990", () => {
  const rental = { ...basePayment, method: "CARD" as const };
  const payments = [rental, recon("CARD")];
  assert.deepEqual(
    computeArchiveCashVisa(payments, {
      effectiveRentalTotal: 69000,
      extrasTotal: 30000,
    }),
    { cash: 0, visa: 99000 },
  );
});

test("F — parking delta updates reconciliation CASH bucket only", () => {
  const payments = [basePayment, recon("CASH")];
  const before = computeArchiveCashVisa(payments, {
    effectiveRentalTotal: 69000,
    extrasTotal: 30000,
  });
  const after = computeArchiveCashVisa(payments, {
    effectiveRentalTotal: 69000,
    extrasTotal: 35000,
  });
  assert.equal(before.cash, 99000);
  assert.equal(after.cash! - before.cash!, 5000);
});

test("I — no RECONCILIATION: extras not allocated to cash/visa", () => {
  assert.equal(reconciliationSettlementMethod([basePayment]), null);
  assert.deepEqual(
    computeArchiveCashVisa([basePayment], {
      effectiveRentalTotal: 69000,
      extrasTotal: 30000,
    }),
    { cash: 69000, visa: 0 },
  );
});

test("H — repeated sync merge does not double-count cash", () => {
  const payments = [basePayment, recon("CASH")];
  const auto = {
    customerName: null,
    customerPhone: null,
    days: 3,
    dailyRate: 20000,
    rentalTotal: 69000,
    cash: 0,
    visa: 0,
    kmOut: null,
    deliveryDate: null,
    deliveryTime: null,
    kmIn: null,
    returnDate: null,
    returnTime: null,
    km: null,
    fuel: 20000,
    salik: null,
    parking: null,
    blackPoints: 10000,
    fines: null,
    total: 30000,
  };
  const once = buildSyncArchiveRowUpdate(null, auto, payments);
  const twice = buildSyncArchiveRowUpdate(null, auto, payments);
  assert.equal(once.cash, 99000);
  assert.equal(twice.cash, 99000);
});

test("J — manual cash override preserved on sync payload", () => {
  const payments = [basePayment, recon("CASH")];
  const existing = {
    id: 1,
    vehicleId: 1,
    contractId: "c1",
    rowOrder: 1,
    manualOverrides: { cash: true },
    cash: 50000,
    visa: 0,
    rentalTotal: 69000,
    total: 30000,
    fuel: 20000,
    blackPoints: 10000,
    salik: null,
    parking: null,
    fines: null,
  } as unknown as ArchiveRow;
  const auto = {
    customerName: null,
    customerPhone: null,
    days: 3,
    dailyRate: 20000,
    rentalTotal: 69000,
    cash: 99000,
    visa: 0,
    kmOut: null,
    deliveryDate: null,
    deliveryTime: null,
    kmIn: null,
    returnDate: null,
    returnTime: null,
    km: null,
    fuel: 25000,
    salik: null,
    parking: null,
    blackPoints: 10000,
    fines: null,
    total: 35000,
  };
  const update = buildSyncArchiveRowUpdate(existing, auto, payments);
  assert.equal(update.cash, 50000);
  assert.equal(update.visa, 0);
});

test("mixed cash/visa rental split keeps the fils total exact", () => {
  const cash = { ...basePayment, amount: 100, method: "CASH" as const };
  const card = { ...basePayment, id: "p2", amount: 200, method: "CARD" as const };
  const split = computeArchiveCashVisa([cash, card], {
    effectiveRentalTotal: 10000,
    extrasTotal: 0,
  });
  assert.equal((split.cash ?? 0) + (split.visa ?? 0), 10000);
});

test("PATCH paymentLedgerAfterPatch uses current total", () => {
  const payments = [basePayment, recon("CARD")];
  const existing = {
    rentalTotal: 69000,
    total: 30000,
    fuel: 20000,
    blackPoints: 10000,
    salik: null,
    parking: null,
    fines: null,
  } as Parameters<typeof paymentLedgerAfterPatch>[0];
  const ledger = paymentLedgerAfterPatch(existing, { salik: 5000, total: 35000 }, payments);
  assert.deepEqual(ledger, { cash: 69000, visa: 35000 });
});
