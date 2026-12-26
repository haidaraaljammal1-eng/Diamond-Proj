import { test } from "node:test";
import assert from "node:assert/strict";
import {
  diagnosticStaffKey,
  feedAvailabilityOf,
  partialBannerMessageKey,
  partialSyncEvidence,
  staffSyncStatus,
} from "./salik-staff-copy.ts";
import type { SalikSummary } from "./api/salik.api.ts";
import { salikEliteWithUnverifiedViolations, salikPanelFixture } from "./salik-panel.fixture.ts";

const partial: SalikSummary = {
  companyId: 1,
  code: "ELITE",
  status: "PARTIAL",
  snapshot: {
    balance: 6300,
    feeds: {
      violations: { checked: "2026-12-19T10:00:00.000Z", warning: "UNVERIFIED", rows: [] },
    },
  },
  feedAvailability: {
    trips: "missing",
    pending: "missing",
    parking: "missing",
    violations: "unverified",
  },
};

test("partial evidence reports balance and missing feeds without inventing success", () => {
  const evidence = partialSyncEvidence(partial);
  assert.equal(evidence.balanceUpdated, true);
  assert.deepEqual(evidence.missingFeeds, ["pending", "parking", "trips"]);
  assert.deepEqual(evidence.unverifiedFeeds, ["violations"]);
});

test("listed available without snapshot evidence stays missing", () => {
  const summary: SalikSummary = {
    companyId: 1,
    code: "ELITE",
    status: "OK",
    feedAvailability: {
      pending: "available",
      parking: "available",
      trips: "available",
      violations: "available",
    },
    snapshot: { feeds: { trips: { checked: "2026-12-20T12:00:00.000Z", rows: [] } } },
  };
  assert.equal(feedAvailabilityOf(summary, "pending"), "missing");
  assert.equal(feedAvailabilityOf(summary, "trips"), "available");
  assert.equal(staffSyncStatus(summary), "PARTIAL");
});

test("missing balance downgrades a claimed OK sync", () => {
  const summary: SalikSummary = {
    ...salikPanelFixture[0]!,
    snapshot: { ...salikPanelFixture[0]!.snapshot, balance: undefined },
  };
  assert.equal(partialSyncEvidence(summary).balanceUpdated, false);
  assert.equal(staffSyncStatus(summary), "PARTIAL");
});

test("verified empty feeds stay available rather than missing", () => {
  const summary: SalikSummary = {
    companyId: 1,
    code: "ELITE",
    status: "OK",
    snapshot: {
      balance: 0,
      feeds: {
        pending: { checked: "2026-12-19T10:00:00.000Z", rows: [] },
      },
    },
  };
  assert.equal(feedAvailabilityOf(summary, "pending"), "available");
  assert.equal(partialSyncEvidence(summary).missingFeeds.includes("pending"), false);
});

test("partial banner key does not imply retained rows when snapshot is empty", () => {
  assert.equal(partialBannerMessageKey(partial), "partialBalanceOnly");
  assert.equal(partialBannerMessageKey(salikEliteWithUnverifiedViolations()), "partialRetained");
});

test("staffSyncStatus keeps OK when all feeds are verified", () => {
  assert.equal(staffSyncStatus(salikPanelFixture[0]!), "OK");
});

test("staffSyncStatus downgrades OK when feed evidence is incomplete", () => {
  const okPartial: SalikSummary = {
    ...salikEliteWithUnverifiedViolations(),
    status: "OK",
  };
  assert.equal(staffSyncStatus(okPartial), "PARTIAL");
});

test("staffSyncStatus preserves READING during in-flight reads", () => {
  const reading: SalikSummary = {
    companyId: 1,
    code: "ELITE",
    status: "READING",
    feedAvailability: {
      pending: "missing",
      parking: "missing",
      trips: "missing",
      violations: "missing",
    },
    snapshot: { balance: 100, feeds: {} },
  };
  assert.equal(staffSyncStatus(reading), "READING");
});

test("staffSyncStatus does not downgrade DRY_OK using a stale persisted snapshot", () => {
  const dry: SalikSummary = {
    companyId: 1,
    code: "ELITE",
    status: "DRY_OK",
    feedAvailability: {
      pending: "missing",
      parking: "missing",
      trips: "missing",
      violations: "unverified",
    },
    snapshot: {
      balance: 100,
      feeds: {
        violations: { checked: "2026-12-19T10:00:00.000Z", warning: "UNVERIFIED", rows: [] },
      },
    },
  };
  assert.equal(staffSyncStatus(dry), "DRY_OK");
});

test("unknown diagnostic codes stay generic for staff", () => {
  assert.equal(
    diagnosticStaffKey({ feed: "pending", stage: "extract", errorCode: "BAD_MONEY" }),
    "diag.BAD_MONEY",
  );
  assert.equal(
    diagnosticStaffKey({ feed: "pending", stage: "extract", errorCode: "secret-html" }),
    "diag.EXTRACTION_FAILED",
  );
});