import { test } from "node:test";
import assert from "node:assert/strict";
import {
  feedAvailabilityFrom,
  lastSuccessAtFromSnapshot,
} from "../../src/modules/integrations/tars-portal/salik/staff-projection";
import type { Snapshot } from "../../src/modules/integrations/tars-portal/salik/read-model";
import { staffSyncStatus } from "../../../frontend/src/modules/tars-session/salik-staff-copy";

const checked = "2026-12-19T08:00:00.000Z";
const older = "2026-12-18T08:00:00.000Z";
const newerAttempt = "2026-12-19T12:00:00.000Z";

function summaryFrom(
  snapshot: Snapshot,
  status: string,
  attempted: string | null = newerAttempt,
) {
  return {
    companyId: 1,
    code: "ELITE" as const,
    status,
    attempted,
    lastSuccessAt: lastSuccessAtFromSnapshot(snapshot),
    snapshot,
    feedAvailability: feedAvailabilityFrom(snapshot, status),
  };
}

test("verified empty violations are available with count zero", () => {
  const snapshot: Snapshot = {
    balance: 100,
    balanceAt: checked,
    feeds: {
      pending: { rows: [{ ref: "p1", plate: "A", at: "x", place: "y", amount: 1 }], checked },
      parking: { rows: [], checked },
      trips: { rows: [], checked },
      violations: { rows: [], checked },
    },
  };
  const availability = feedAvailabilityFrom(snapshot, "OK");
  assert.equal(availability.violations, "available");
  assert.equal(availability.pending, "available");
  assert.equal(staffSyncStatus(summaryFrom(snapshot, "OK")), "OK");
});

test("all four feeds verified empty", () => {
  const snapshot: Snapshot = {
    balance: 0,
    balanceAt: checked,
    feeds: {
      pending: { rows: [], checked },
      parking: { rows: [], checked },
      trips: { rows: [], checked },
      violations: { rows: [], checked },
    },
  };
  const availability = feedAvailabilityFrom(snapshot, "OK");
  for (const feed of ["pending", "parking", "trips", "violations"] as const) {
    assert.equal(availability[feed], "available");
  }
});

test("absent feed stays missing", () => {
  const snapshot: Snapshot = {
    balance: 50,
    balanceAt: checked,
    feeds: { pending: { rows: [], checked } },
  };
  assert.equal(feedAvailabilityFrom(snapshot, "PARTIAL").parking, "missing");
});

test("unverified and count mismatch retain semantics", () => {
  const snapshot: Snapshot = {
    feeds: {
      violations: { rows: [], checked, warning: "UNVERIFIED" },
      trips: { rows: [], checked, warning: "COUNT_MISMATCH" },
    },
  };
  const availability = feedAvailabilityFrom(snapshot, "PARTIAL");
  assert.equal(availability.violations, "unverified");
  assert.equal(availability.trips, "warning");
});

test("READING keeps in-progress badge with incomplete prior snapshot", () => {
  const snapshot: Snapshot = {
    balance: 50,
    balanceAt: older,
    feeds: { pending: { rows: [], checked: older } },
  };
  const summary = summaryFrom(snapshot, "READING");
  assert.equal(staffSyncStatus(summary), "READING");
  assert.equal(summary.lastSuccessAt, older);
  assert.equal(summary.attempted, newerAttempt);
});

test("FAILED after previous success keeps lastSuccessAt from snapshot evidence", () => {
  const snapshot: Snapshot = {
    balance: 50,
    balanceAt: older,
    meta: { lastSuccessAt: older },
    feeds: {
      pending: { rows: [{ ref: "p1", plate: "A", at: "x", place: "y", amount: 1 }], checked: older },
    },
  };
  const summary = summaryFrom(snapshot, "FAILED");
  assert.equal(summary.lastSuccessAt, older);
  assert.notEqual(summary.lastSuccessAt, newerAttempt);
});

test("DRY_OK does not treat stale snapshot as dry-run completeness downgrade", () => {
  const snapshot: Snapshot = {
    balance: 50,
    balanceAt: older,
    feeds: { pending: { rows: [], checked: older } },
  };
  assert.equal(staffSyncStatus(summaryFrom(snapshot, "DRY_OK")), "DRY_OK");
});

test("balance-only partial uses balanceAt without fabricating feed zeros", () => {
  const snapshot: Snapshot = {
    balance: 105_520,
    balanceAt: checked,
    feeds: {
      violations: { rows: [], checked, warning: "UNVERIFIED" },
    },
  };
  assert.equal(lastSuccessAtFromSnapshot(snapshot), checked);
  const availability = feedAvailabilityFrom(snapshot, "PARTIAL");
  assert.equal(availability.pending, "missing");
  assert.equal(availability.violations, "unverified");
  assert.equal(staffSyncStatus(summaryFrom(snapshot, "PARTIAL")), "PARTIAL");
});

test("unverified feed checked timestamp is not treated as last success", () => {
  const snapshot: Snapshot = {
    balanceAt: older,
    feeds: {
      violations: { rows: [], checked: newerAttempt, warning: "UNVERIFIED" },
    },
  };
  assert.equal(lastSuccessAtFromSnapshot(snapshot), older);
});

test("meta lastSuccessAt preferred for legacy rows", () => {
  const snapshot: Snapshot = {
    balanceAt: older,
    meta: { lastSuccessAt: checked },
    feeds: { pending: { rows: [], checked: older } },
  };
  assert.equal(lastSuccessAtFromSnapshot(snapshot), checked);
});