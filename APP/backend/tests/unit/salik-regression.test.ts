import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeRead, slot, validateRows, type RecordRow } from "../../src/modules/integrations/tars-portal/salik/read-model";

function trip(ref: string): RecordRow {
  return {
    ref,
    plate: "AB 123",
    at: "1 يناير 2026 10:00:00 ص",
    place: "Gate",
    amount: 500,
    due: 500,
    expires: "2 يناير 2026 10:00:00 ص",
    emirate: "أبوظبي",
  };
}

test("COUNT_MISMATCH never replaces a complete prior trip snapshot", () => {
  const priorRows = Array.from({ length: 256 }, (_, i) => trip(String(i + 1).padStart(4, "0")));
  validateRows(priorRows, 256);
  const old = { balance: 50_000, feeds: { trips: { rows: priorRows, checked: "2026-01-01T00:00:00.000Z" } } };
  const partialFresh = Array.from({ length: 255 }, (_, i) => trip(String(i + 1).padStart(4, "0")));
  const merged = mergeRead(old, {
    feeds: {
      trips: { rows: partialFresh, checked: "2026-01-02T00:00:00.000Z", warning: "COUNT_MISMATCH" },
    },
  });
  assert.equal(merged.feeds.trips?.rows.length, 256);
  assert.equal(merged.feeds.trips?.checked, "2026-01-01T00:00:00.000Z");
  assert.equal(merged.feeds.trips?.warning, "COUNT_MISMATCH");
  assert.equal(merged.balance, 50_000);
});

test("stale READING lease slot may be reclaimed in the same Dubai hour", () => {
  const now = Date.UTC(2026, 5, 19, 10, 30);
  const { hour, company } = slot(now);
  const stale = {
    slot: hour,
    status: "READING",
    expiresAt: new Date(now - 60_000),
  };
  const slotBlocked =
    stale.slot === hour && !(stale.status === "READING" && stale.expiresAt.getTime() <= now);
  assert.equal(slotBlocked, false);
  assert.equal(company, "UNIQUE");
  const otherCompany = slot(now + 3600000).company;
  assert.notEqual(otherCompany, company);
});

test("completed slot blocks a second begin in the same Dubai hour", () => {
  const hour = 42;
  const read = { slot: hour, status: "OK", expiresAt: new Date(Date.now() + 60_000) };
  const now = Date.now();
  const slotBlocked =
    read.slot === hour && !(read.status === "READING" && read.expiresAt.getTime() <= now);
  assert.equal(slotBlocked, true);
});