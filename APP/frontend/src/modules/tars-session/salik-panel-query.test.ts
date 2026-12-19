import { test } from "node:test";
import assert from "node:assert/strict";
import {
  feedIsVerified,
  filterRows,
  pageSlice,
  sortRows,
  sumOutstanding,
} from "./salik-panel-query.ts";
import type { SalikRecord } from "./api/salik.api";

const rows: SalikRecord[] = Array.from({ length: 256 }, (_, i) => ({
  ref: `E-P${1000 + i}`,
  plate: i % 2 === 0 ? "AB 123" : "CD 456",
  place: i % 3 === 0 ? "Gate" : "Al Maktoum Bridge northbound plaza",
  at: `2026-12-${String((i % 18) + 1).padStart(2, "0")}T08:15:00.000Z`,
  amount: 400 + i,
  due: i % 4 === 0 ? 0 : 400 + i,
}));

test("cached Salik query filters, sorts and pages 256 rows without dropping records", () => {
  const searched = filterRows(rows, {
    search: "CD 456",
    pay: "all",
    vehicle: "",
    from: "",
    to: "",
  });
  assert.equal(searched.length, 128);
  const unpaid = filterRows(rows, {
    search: "",
    pay: "outstanding",
    vehicle: "AB 123",
    from: "",
    to: "",
  });
  assert.ok(unpaid.every((row) => row.plate === "AB 123" && (row.due ?? row.amount) > 0));
  const sorted = sortRows(rows, "amount", "desc");
  assert.equal(sorted[0]?.amount, 400 + 255);
  const first = pageSlice(sorted, 0, 10);
  assert.equal(first.rows.length, 10);
  assert.equal(first.end, 10);
  const last = pageSlice(sorted, 25, 10);
  assert.equal(last.rows.length, 6);
  assert.equal(last.start, 250);
  const seen = new Set<string>();
  for (let page = 0; page < first.pages; page += 1) {
    for (const row of pageSlice(rows, page, 10).rows) seen.add(row.ref);
  }
  assert.equal(seen.size, 256);
  assert.equal(feedIsVerified({ checked: "x", warning: "UNVERIFIED", rows: [] }), false);
  assert.equal(feedIsVerified({ checked: "x", warning: "COUNT_MISMATCH", rows }), false);
  assert.equal(feedIsVerified({ checked: "x", rows }), true);
  assert.ok(sumOutstanding(rows) > 0);
});
