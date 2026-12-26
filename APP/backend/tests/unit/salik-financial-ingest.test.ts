import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { evaluateFreshFeeds } from "src/modules/integrations/tars-portal/salik/feed-gate";
import { resolveSalikEligibility } from "src/modules/integrations/tars-portal/salik/eligibility";
import { salikIdentityKey } from "src/modules/integrations/tars-portal/salik/identity";
import { parseSalikOccurredAt, parseSalikOccurrence } from "src/modules/integrations/tars-portal/salik/occurred-at";
import { salikFinancialAttachEnabled } from "src/modules/integrations/tars-portal/salik/feed-gate";
import { sumFils } from "src/modules/money/fils";

const checked = "2026-12-26T00:00:00.000Z";

describe("salik financial ingest gates", () => {
  it("ingests verified feeds inside a PARTIAL snapshot and skips COUNT_MISMATCH", () => {
    const result = evaluateFreshFeeds({
      fresh: {
        feeds: {
          trips: { rows: [], checked, warning: "COUNT_MISMATCH" },
          parking: {
            rows: [{ ref: "P1", plate: "A 1", at: "12 ديسمبر 2026", place: "P", amount: 1250, due: 1250, paid: 0 }],
            checked,
          },
        },
      },
      dryRun: false,
      failed: false,
      accountMatched: true,
      companyMatched: true,
      now: new Date(checked),
    });
    assert.equal(result.rejectBatch, null);
    assert.equal(result.decisions.find((row) => row.feed === "trips")?.ingest, false);
    assert.equal(result.decisions.find((row) => row.feed === "parking")?.ingest, true);
    assert.equal(result.decisions.find((row) => row.feed === "violations")?.ingest, false);
  });

  it("rejects the batch on account mismatch and dry-run", () => {
    assert.equal(
      evaluateFreshFeeds({
        fresh: { feeds: {} },
        dryRun: false,
        failed: false,
        accountMatched: false,
        companyMatched: true,
      }).rejectBatch,
      "ACCOUNT_MISMATCH",
    );
    assert.equal(
      evaluateFreshFeeds({
        fresh: { feeds: {} },
        dryRun: true,
        failed: false,
        accountMatched: true,
        companyMatched: true,
      }).rejectBatch,
      "DRY_RUN",
    );
  });

  it("keeps missing amounts distinct from zero and requires an effective timestamp", () => {
    const occurredAt = new Date("2026-12-20T06:00:00.000Z");
    assert.equal(
      resolveSalikEligibility({
        amountFils: null,
        occurredAt,
        financialEffectiveAt: occurredAt,
        reviewRequired: false,
      }),
      "MISSING_AMOUNT",
    );
    assert.equal(
      resolveSalikEligibility({
        amountFils: 0,
        occurredAt,
        financialEffectiveAt: occurredAt,
        reviewRequired: false,
      }),
      "INFORMATIONAL_ZERO",
    );
    assert.equal(
      resolveSalikEligibility({
        amountFils: 420,
        occurredAt,
        financialEffectiveAt: null,
        reviewRequired: false,
      }),
      "NO_EFFECTIVE_TIMESTAMP",
    );
    assert.equal(
      resolveSalikEligibility({
        amountFils: 420,
        occurredAt,
        financialEffectiveAt: new Date("2026-12-21T00:00:00.000Z"),
        reviewRequired: false,
      }),
      "BEFORE_EFFECTIVE",
    );
    assert.equal(
      resolveSalikEligibility({
        amountFils: 420,
        occurredAt,
        financialEffectiveAt: new Date("2026-12-20T00:00:00.000Z"),
        reviewRequired: false,
      }),
      "ELIGIBLE_FOR_15D",
    );
  });

  it("scopes identity by company, account and kind", () => {
    assert.notEqual(
      salikIdentityKey({ companyId: 1, accountId: "a", kind: "TOLL", officialRef: "9" }),
      salikIdentityKey({ companyId: 2, accountId: "a", kind: "TOLL", officialRef: "9" }),
    );
    assert.notEqual(
      salikIdentityKey({ companyId: 1, accountId: "a", kind: "TOLL", officialRef: "9" }),
      salikIdentityKey({ companyId: 1, accountId: "a", kind: "PARKING", officialRef: "9" }),
    );
  });

  it("parses Dubai portal times to UTC and keeps fils aggregation exact", () => {
    assert.equal(parseSalikOccurredAt("12 ديسمبر 2026 10:00:00 ص")?.toISOString(), "2026-12-12T06:00:00.000Z");
    assert.equal(parseSalikOccurredAt("2026-12-12T10:00:00+04:00")?.toISOString(), "2026-12-12T06:00:00.000Z");
    assert.equal(sumFils([630, 420, 1250]), 2300);
  });

  it("treats date-only parking as a Dubai day period rather than midnight custody", () => {
    const occurrence = parseSalikOccurrence("12 ديسمبر 2026");
    assert.equal(occurrence?.precision, "DATE_ONLY");
    assert.equal(occurrence?.periodStart.toISOString(), "2026-12-11T20:00:00.000Z");
    assert.equal(occurrence?.periodEnd.toISOString(), "2026-12-12T20:00:00.000Z");
  });

  it("keeps financial attachment disabled unless ingest is also enabled", () => {
    const previousIngest = process.env.SALIK_FINANCIAL_INGEST_ENABLED;
    const previousAttach = process.env.SALIK_FINANCIAL_ATTACH_ENABLED;
    process.env.SALIK_FINANCIAL_INGEST_ENABLED = "false";
    process.env.SALIK_FINANCIAL_ATTACH_ENABLED = "true";
    assert.equal(salikFinancialAttachEnabled(), false);
    if (previousIngest === undefined) delete process.env.SALIK_FINANCIAL_INGEST_ENABLED;
    else process.env.SALIK_FINANCIAL_INGEST_ENABLED = previousIngest;
    if (previousAttach === undefined) delete process.env.SALIK_FINANCIAL_ATTACH_ENABLED;
    else process.env.SALIK_FINANCIAL_ATTACH_ENABLED = previousAttach;
  });
});
