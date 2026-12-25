import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  ledgerKindLabel,
  ledgerMovementLabel,
  ledgerSourceFromKind,
  ledgerSourceLabel,
  toLedgerApiFilters,
} from "./finance-labels.ts";
import { resolveFinancePeriodRange } from "./finance-period.ts";
import {
  applySimulatedManualExpenseCorrection,
  buildFinanceSimulationOverlay,
  deriveFinanceAnalytics,
  deriveFinanceSummary,
  filterSimulatedLedger,
  FINANCE_SIMULATION_OUTSTANDING_TOTAL,
  FINANCE_SIMULATION_RECEIVABLE_COUNT,
} from "./finance-simulation.ts";
import { formatSignedFinanceAed } from "./format-finance-money.ts";

const t = (key: string) => {
  const labels: Record<string, string> = {
    "ledgerMovement.COLLECTION": "Customer Collection",
    "ledgerMovement.EXPENSE": "Expense",
    "ledgerMovement.VOIDED": "Voided",
    "ledgerSource.RENTAL_PAYMENT": "Rental Payment",
    "ledgerSource.RENEWAL_PAYMENT": "Renewal Payment",
    "ledgerSource.RECONCILIATION_PAYMENT": "Return Reconciliation",
    "ledgerSource.POST_CLOSE_RECEIVABLE_PAYMENT": "Post-Close Charge",
    "ledgerSource.ROAD_LIABILITY_PAYMENT": "Road Liability Collection",
    "ledgerSource.MAINTENANCE_EXPENSE": "Maintenance",
    "ledgerSource.MANUAL_EXPENSE": "Manual Expense",
  };
  return labels[key] ?? key;
};

const NOW = new Date(2026, 8, 11, 12, 0, 0, 0);

describe("ledger column semantics", () => {
  it("maps voided Manual Expense as Voided with Manual Expense source", () => {
    assert.equal(ledgerMovementLabel("VOIDED", t), "Voided");
    assert.equal(ledgerSourceFromKind("MANUAL_EXPENSE_REVERSAL"), "MANUAL_EXPENSE");
    assert.equal(ledgerSourceLabel("MANUAL_EXPENSE", t), "Manual Expense");
    assert.notEqual(ledgerSourceFromKind("MANUAL_EXPENSE_REVERSAL"), "VOIDED");
    assert.notEqual(ledgerKindLabel("MANUAL_EXPENSE_REVERSAL", t), "Expense Reversal");
  });

  it("maps rental collection as Customer Collection / Rental Payment", () => {
    assert.equal(ledgerMovementLabel("COLLECTION", t), "Customer Collection");
    assert.equal(ledgerSourceFromKind("RENTAL_PAYMENT"), "RENTAL_PAYMENT");
    assert.equal(ledgerSourceLabel("RENTAL_PAYMENT", t), "Rental Payment");
  });

  it("maps maintenance as Expense / Maintenance", () => {
    assert.equal(ledgerMovementLabel("EXPENSE", t), "Expense");
    assert.equal(ledgerSourceFromKind("MAINTENANCE_EXPENSE"), "MAINTENANCE_EXPENSE");
    assert.equal(ledgerSourceLabel("MAINTENANCE_EXPENSE", t), "Maintenance");
  });
});

describe("ledger filter mapping", () => {
  it("maps independent Movement and Source combinations onto backend params", () => {
    assert.deepEqual(toLedgerApiFilters("COLLECTION", "RENTAL_PAYMENT"), {
      kind: "RENTAL_PAYMENT",
      sourceType: null,
      direction: "COLLECTION",
    });
    assert.deepEqual(toLedgerApiFilters("COLLECTION", "RENEWAL_PAYMENT"), {
      kind: "RENEWAL_PAYMENT",
      sourceType: null,
      direction: "COLLECTION",
    });
    assert.deepEqual(toLedgerApiFilters("COLLECTION", "RECONCILIATION_PAYMENT"), {
      kind: "RECONCILIATION_PAYMENT",
      sourceType: null,
      direction: "COLLECTION",
    });
    assert.deepEqual(toLedgerApiFilters("COLLECTION", "POST_CLOSE_RECEIVABLE_PAYMENT"), {
      kind: "POST_CLOSE_RECEIVABLE_PAYMENT",
      sourceType: null,
      direction: "COLLECTION",
    });
    assert.deepEqual(toLedgerApiFilters("EXPENSE", "MAINTENANCE_EXPENSE"), {
      kind: "MAINTENANCE_EXPENSE",
      sourceType: null,
      direction: "EXPENSE",
    });
    assert.deepEqual(toLedgerApiFilters("EXPENSE", "MANUAL_EXPENSE"), {
      kind: "MANUAL_EXPENSE",
      sourceType: null,
      direction: "EXPENSE",
    });
    assert.deepEqual(toLedgerApiFilters("VOIDED", "MANUAL_EXPENSE"), {
      kind: "MANUAL_EXPENSE",
      sourceType: null,
      direction: "VOIDED",
    });
    assert.deepEqual(toLedgerApiFilters(null, "MANUAL_EXPENSE"), {
      kind: null,
      sourceType: "MANUAL_EXPENSE",
      direction: null,
    });
    assert.deepEqual(toLedgerApiFilters("COLLECTION", null), {
      kind: null,
      sourceType: null,
      direction: "COLLECTION",
    });
  });
});

describe("signed amount presentation", () => {
  it("prefixes collection and expense without using +AED for a voided operational row", () => {
    assert.equal(formatSignedFinanceAed(1500, "COLLECTION"), "+ AED 1,500");
    assert.equal(formatSignedFinanceAed(850, "EXPENSE"), "- AED 850");
    assert.equal(ledgerMovementLabel("VOIDED", t), "Voided");
    assert.notEqual(ledgerMovementLabel("VOIDED", t), "Customer Collection");
  });
});

describe("finance simulation fixtures", () => {
  const overlay = buildFinanceSimulationOverlay(NOW);

  it("covers every movement and source combination", () => {
    const byKind = new Map(overlay.movements.map((row) => [row.kind, row]));
    assert.equal(byKind.get("RENTAL_PAYMENT")?.direction, "COLLECTION");
    assert.equal(byKind.get("RENTAL_PAYMENT")?.amount, 150000);
    assert.equal(byKind.get("RENEWAL_PAYMENT")?.amount, 50000);
    assert.equal(byKind.get("RECONCILIATION_PAYMENT")?.amount, 57000);
    assert.equal(byKind.get("POST_CLOSE_RECEIVABLE_PAYMENT")?.amount, 12000);
    assert.equal(byKind.get("MAINTENANCE_EXPENSE")?.direction, "EXPENSE");
    assert.equal(byKind.get("MAINTENANCE_EXPENSE")?.amount, 85000);
    assert.ok(overlay.movements.some((row) => row.kind === "MANUAL_EXPENSE" && row.amount === 8000));
    const reversal = overlay.movements.find((row) => row.direction === "EXPENSE_REVERSAL");
    assert.ok(reversal);
    assert.equal(reversal?.amount, 10000);
    assert.equal(ledgerSourceFromKind(reversal!.kind), "MANUAL_EXPENSE");
    assert.equal(reversal?.kind, "MANUAL_EXPENSE_REVERSAL");
  });

  it("includes all four open receivable types with invariant outstanding", () => {
    const types = overlay.receivables.map((row) => row.sourceType).sort();
    assert.deepEqual(types, [
      "POST_CLOSE_RECEIVABLE",
      "RECONCILIATION",
      "RENEWAL",
      "RENTAL",
    ]);
    assert.equal(overlay.receivables.length, FINANCE_SIMULATION_RECEIVABLE_COUNT);
    const total = overlay.receivables.reduce((sum, row) => sum + row.outstandingAmount, 0);
    assert.equal(total, FINANCE_SIMULATION_OUTSTANDING_TOTAL);
    assert.ok(overlay.receivables.some((row) => row.contractNumber === "DE-2026-00131"));
    assert.ok(overlay.receivables.some((row) => row.contractNumber === "DE-2026-00125"));
    assert.ok(overlay.receivables.some((row) => row.contractNumber === "DE-2026-00118"));
    assert.ok(overlay.receivables.some((row) => row.contractNumber === "DE-2026-00102"));
  });

  it("computes exact Today / Week / Month KPIs and keeps outstanding invariant", () => {
    const today = resolveFinancePeriodRange("today", undefined, undefined, NOW);
    const week = resolveFinancePeriodRange("week", undefined, undefined, NOW);
    const month = resolveFinancePeriodRange("month", undefined, undefined, NOW);

    const todaySummary = deriveFinanceSummary(overlay, today.from, today.to);
    const weekSummary = deriveFinanceSummary(overlay, week.from, week.to);
    const monthSummary = deriveFinanceSummary(overlay, month.from, month.to);

    assert.equal(todaySummary.collected, 150000);
    assert.equal(todaySummary.expenses, 8000);
    assert.equal(todaySummary.netMovement, 142000);

    assert.equal(weekSummary.collected, 269000);
    assert.equal(weekSummary.expenses, 127000);
    assert.equal(weekSummary.netMovement, 142000);

    assert.equal(monthSummary.collected, 269000);
    assert.equal(monthSummary.expenses, 152000);
    assert.equal(monthSummary.netMovement, 117000);

    assert.equal(todaySummary.outstanding, FINANCE_SIMULATION_OUTSTANDING_TOTAL);
    assert.equal(weekSummary.outstanding, FINANCE_SIMULATION_OUTSTANDING_TOTAL);
    assert.equal(monthSummary.outstanding, FINANCE_SIMULATION_OUTSTANDING_TOTAL);
    assert.equal(todaySummary.openReceivablesCount, 4);
  });

  it("nets the cleaning correction chain to AED 80, not 180 or -20", () => {
    const week = resolveFinancePeriodRange("week", undefined, undefined, NOW);
    const chain = overlay.movements.filter(
      (row) =>
        row.category === "VEHICLE_CLEANING" &&
        new Date(row.occurredAt).getTime() >= new Date(week.from).getTime(),
    );
    const gross = chain
      .filter((row) => row.direction === "EXPENSE")
      .reduce((sum, row) => sum + row.amount, 0);
    const reverse = chain
      .filter((row) => row.direction === "EXPENSE_REVERSAL")
      .reduce((sum, row) => sum + row.amount, 0);
    assert.equal(gross - reverse, 8000);
    assert.equal(gross, 18000);
    assert.notEqual(gross - reverse, 180);
    assert.notEqual(gross - reverse, -20);
  });

  it("shows a standalone voided cleaning row and one active in-place corrected expense", () => {
    const week = resolveFinancePeriodRange("week", undefined, undefined, NOW);
    const operational = filterSimulatedLedger(
      overlay,
      {
        search: "",
        from: week.from,
        to: week.to,
        direction: null,
        displaySource: "MANUAL_EXPENSE",
        page: 1,
        pageSize: 50,
        sort: "occurredAt:desc",
      },
      "en",
    );
    const cleaning = operational.data.filter((row) => row.category === "VEHICLE_CLEANING");
    assert.equal(
      cleaning.some((row) => row.kind === "MANUAL_EXPENSE_REVERSAL"),
      false,
    );
    assert.ok(
      cleaning.some(
        (row) => row.amount === 10000 && row.manualExpenseStatus === "VOID" && row.kind === "MANUAL_EXPENSE",
      ),
    );
    assert.ok(
      cleaning.some(
        (row) => row.amount === 8000 && row.manualExpenseStatus === "ACTIVE" && row.kind === "MANUAL_EXPENSE",
      ),
    );
  });

  it("applies simulated correction in place with history and no replacement movement", () => {
    const activeCleaning = overlay.movements.find(
      (row) => row.amount === 8000 && row.kind === "MANUAL_EXPENSE" && row.manualExpenseId,
    );
    assert.ok(activeCleaning?.manualExpenseId);
    const id = activeCleaning.manualExpenseId!;
    const existing = overlay.expenses[id];
    assert.equal(existing.correctionOfExpenseId, null);
    assert.ok(existing.correctionHistory.some((revision) =>
      revision.changes.some((change) => change.field === "amount" && change.before === 100 && change.after === 80),
    ));

    const beforeCount = overlay.movements.length;
    const result = applySimulatedManualExpenseCorrection(overlay, id, {
      amount: 70,
      category: existing.category,
      recognizedAt: existing.recognizedAt,
      description: existing.description,
      vehicleId: existing.vehicle?.id ?? null,
      vendorName: existing.vendorName,
      receiptNumber: existing.receiptNumber,
      note: existing.note,
    });
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.detail.id, id);
    assert.equal(result.detail.amount, 70);
    assert.equal(result.detail.status, "ACTIVE");
    assert.equal(result.overlay.movements.length, beforeCount);
    assert.equal(
      result.overlay.movements.filter((row) => row.manualExpenseId === id && row.kind === "MANUAL_EXPENSE").length,
      1,
    );
    assert.equal(result.overlay.movements.some((row) => row.kind === "MANUAL_EXPENSE" && row.amount === 7000), true);
    assert.equal(result.detail.correctionHistory[0]?.changes[0]?.before, 80);
    assert.equal(result.detail.correctionHistory[0]?.changes[0]?.after, 70);
    assert.ok(result.detail.correctionHistory.length >= 2);

    const noChange = applySimulatedManualExpenseCorrection(result.overlay, id, {
      amount: 70,
      category: existing.category,
      recognizedAt: existing.recognizedAt,
      description: existing.description,
      vehicleId: existing.vehicle?.id ?? null,
      vendorName: existing.vendorName,
      receiptNumber: existing.receiptNumber,
      note: existing.note,
    });
    assert.equal(noChange.ok, false);
    if (!noChange.ok) assert.equal(noChange.reason, "FINANCE_EXPENSE_NO_CHANGES");

    const voided = Object.values(overlay.expenses).find((expense) => expense.status === "VOID");
    assert.ok(voided);
    const voidedResult = applySimulatedManualExpenseCorrection(overlay, voided.id, {
      amount: 1,
      category: "PARKING",
      recognizedAt: voided.recognizedAt,
      description: "nope",
    });
    assert.equal(voidedResult.ok, false);
    if (!voidedResult.ok) assert.equal(voidedResult.reason, "FINANCE_EXPENSE_NOT_ACTIVE");
  });

  it("matches outstanding and expense breakdowns to KPIs and reduces cleaning by reversal", () => {
    const month = resolveFinancePeriodRange("month", undefined, undefined, NOW);
    const summary = deriveFinanceSummary(overlay, month.from, month.to);
    const analytics = deriveFinanceAnalytics(overlay, month.from, month.to);

    const outstandingTotal = analytics.outstandingBreakdown.reduce(
      (sum, row) => sum + row.amount,
      0,
    );
    assert.equal(outstandingTotal, summary.outstanding);
    assert.equal(analytics.outstandingBreakdown.length, 4);

    const expenseTotal = analytics.expenseBreakdown.reduce((sum, row) => sum + row.amount, 0);
    assert.equal(expenseTotal, summary.expenses);
    assert.equal(
      analytics.expenseBreakdown.some((row) => row.category === "EXPENSE_REVERSAL"),
      false,
    );
    const cleaning = analytics.expenseBreakdown.find((row) => row.category === "VEHICLE_CLEANING");
    assert.equal(cleaning?.amount, 8000);

    const trendCollected = analytics.trend.reduce((sum, row) => sum + row.collected, 0);
    const trendExpenses = analytics.trend.reduce((sum, row) => sum + row.expenses, 0);
    assert.equal(trendCollected, summary.collected);
    assert.equal(trendExpenses, summary.expenses);
  });

  it("filters movement, source, combinations, search, and clear", () => {
    const month = resolveFinancePeriodRange("month", undefined, undefined, NOW);
    const base = {
      search: "",
      from: month.from,
      to: month.to,
      direction: null,
      displaySource: null,
      page: 1,
      pageSize: 50,
      sort: "occurredAt:desc",
    } as const;

    const collections = filterSimulatedLedger(
      overlay,
      { ...base, direction: "COLLECTION" },
      "en",
    );
    assert.ok(collections.meta.total >= 4);
    assert.ok(collections.data.every((row) => row.direction === "COLLECTION"));

    const expenses = filterSimulatedLedger(overlay, { ...base, direction: "EXPENSE" }, "en");
    assert.ok(expenses.data.every((row) => row.direction === "EXPENSE"));
    assert.equal(
      expenses.data.some((row) => row.kind === "MANUAL_EXPENSE" && row.manualExpenseStatus === "VOID"),
      false,
    );
    assert.equal(
      expenses.data.some((row) => row.kind === "MANUAL_EXPENSE" && row.amount === 10000),
      false,
    );

    const all = filterSimulatedLedger(overlay, { ...base, direction: null }, "en");
    assert.ok(
      all.data.some(
        (row) =>
          row.kind === "MANUAL_EXPENSE" &&
          row.amount === 10000 &&
          row.manualExpenseStatus === "VOID",
      ),
    );
    assert.equal(
      all.data.some((row) => row.kind === "MANUAL_EXPENSE_REVERSAL"),
      false,
    );

    const voided = filterSimulatedLedger(overlay, { ...base, direction: "VOIDED" }, "en");
    assert.ok(voided.meta.total >= 1);
    assert.ok(voided.data.every((row) => row.kind === "MANUAL_EXPENSE" && row.manualExpenseStatus === "VOID"));
    assert.equal(
      voided.data.some((row) => row.kind === "MANUAL_EXPENSE_REVERSAL"),
      false,
    );

    for (const source of [
      "RENTAL_PAYMENT",
      "RENEWAL_PAYMENT",
      "RECONCILIATION_PAYMENT",
      "POST_CLOSE_RECEIVABLE_PAYMENT",
      "MAINTENANCE_EXPENSE",
      "MANUAL_EXPENSE",
    ] as const) {
      const result = filterSimulatedLedger(
        overlay,
        { ...base, displaySource: source },
        "en",
      );
      assert.ok(result.meta.total >= 1, `source ${source} should return rows`);
    }

    const rental = filterSimulatedLedger(
      overlay,
      { ...base, direction: "COLLECTION", displaySource: "RENTAL_PAYMENT" },
      "en",
    );
    assert.equal(rental.meta.total, 1);
    assert.equal(rental.data[0]?.kind, "RENTAL_PAYMENT");

    const renewal = filterSimulatedLedger(
      overlay,
      { ...base, direction: "COLLECTION", displaySource: "RENEWAL_PAYMENT" },
      "en",
    );
    assert.equal(renewal.data[0]?.kind, "RENEWAL_PAYMENT");

    const recon = filterSimulatedLedger(
      overlay,
      { ...base, direction: "COLLECTION", displaySource: "RECONCILIATION_PAYMENT" },
      "en",
    );
    assert.equal(recon.data[0]?.kind, "RECONCILIATION_PAYMENT");

    const postClose = filterSimulatedLedger(
      overlay,
      { ...base, direction: "COLLECTION", displaySource: "POST_CLOSE_RECEIVABLE_PAYMENT" },
      "en",
    );
    assert.equal(postClose.data[0]?.kind, "POST_CLOSE_RECEIVABLE_PAYMENT");

    const maintenance = filterSimulatedLedger(
      overlay,
      { ...base, direction: "EXPENSE", displaySource: "MAINTENANCE_EXPENSE" },
      "en",
    );
    assert.equal(maintenance.data[0]?.kind, "MAINTENANCE_EXPENSE");

    const manual = filterSimulatedLedger(
      overlay,
      { ...base, direction: "EXPENSE", displaySource: "MANUAL_EXPENSE" },
      "en",
    );
    assert.ok(manual.data.every((row) => row.kind === "MANUAL_EXPENSE"));
    assert.equal(
      manual.data.some((row) => row.kind === "MANUAL_EXPENSE_REVERSAL"),
      false,
    );
    assert.equal(
      manual.data.some((row) => row.manualExpenseStatus === "VOID"),
      false,
    );

    const voidedCombo = filterSimulatedLedger(
      overlay,
      { ...base, direction: "VOIDED", displaySource: "MANUAL_EXPENSE" },
      "en",
    );
    assert.ok(voidedCombo.meta.total >= 1);
    assert.ok(
      voidedCombo.data.every(
        (row) => row.kind === "MANUAL_EXPENSE" && row.manualExpenseStatus === "VOID",
      ),
    );
    assert.equal(ledgerSourceFromKind(voidedCombo.data[0]!.kind), "MANUAL_EXPENSE");

    const search = filterSimulatedLedger(
      overlay,
      { ...base, search: "DE-2026-00124" },
      "en",
    );
    assert.equal(search.meta.total, 1);

    const vendorSearch = filterSimulatedLedger(
      overlay,
      { ...base, search: "Pearl Valet" },
      "en",
    );
    assert.ok(vendorSearch.meta.total >= 1);

    const cleared = filterSimulatedLedger(overlay, { ...base }, "en");
    assert.ok(cleared.meta.total > search.meta.total);
  });

  it("does not import Finance APIs or mutate backends", () => {
    const source = readFileSync(new URL("./finance-simulation.ts", import.meta.url), "utf8");
    assert.equal(source.includes("finance.api"), false);
    assert.equal(source.includes("apiRequest"), false);
    assert.equal(/method:\s*"(POST|PUT|PATCH|DELETE)"/.test(source), false);
  });

  it("does not treat an open receivable as a ledger collection", () => {
    const month = resolveFinancePeriodRange("month", undefined, undefined, NOW);
    const openRecon = overlay.receivables.find((row) => row.contractNumber === "DE-2026-00118");
    assert.equal(openRecon?.outstandingAmount, 57000);
    assert.equal(
      overlay.movements.some(
        (row) =>
          row.contract?.contractNumber === "DE-2026-00118" && row.direction === "COLLECTION",
      ),
      false,
    );
    const paidRecon = overlay.movements.find(
      (row) => row.kind === "RECONCILIATION_PAYMENT",
    );
    assert.equal(paidRecon?.contract?.contractNumber, "DE-2026-00119");
    assert.ok(inMonth(paidRecon!.occurredAt, month.from, month.to));
  });
});

function inMonth(occurredAt: string, from: string, to: string): boolean {
  const time = new Date(occurredAt).getTime();
  return time >= new Date(from).getTime() && time < new Date(to).getTime();
}
