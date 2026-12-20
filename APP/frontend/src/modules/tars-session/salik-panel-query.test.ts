import { test } from "node:test";
import assert from "node:assert/strict";
import {
  feedIsVerified,
  filterRows,
  mobileCardHeadlineFils,
  outstandingOf,
  pageSlice,
  sortRows,
  sumFeedTotal,
  sumOutstanding,
} from "./salik-panel-query.ts";
import type { SalikRecord } from "./api/salik.api";
import { salikPanelFixture } from "./salik-panel.fixture.test.ts";

const rows: SalikRecord[] = Array.from({ length: 256 }, (_, i) => ({
  ref: `E-P${1000 + i}`,
  plate: i % 2 === 0 ? "AB 123" : "CD 456",
  place: i % 3 === 0 ? "Gate" : "Al Maktoum Bridge northbound plaza",
  at: `2026-12-${String((i % 18) + 1).padStart(2, "0")}T08:15:00.000Z`,
  amount: 400 + i,
  due: i % 4 === 0 ? 0 : 400 + i,
}));

const tollRow: SalikRecord = {
  ref: "E-T3003",
  plate: "GH 210",
  emirate: "دبي",
  at: "2026-12-09T04:50:00.000Z",
  place: "Gate",
  amount: 400,
  due: 0,
  direction: "شمال",
};

test("cached Salik query filters, sorts and pages 256 rows without dropping records", () => {
  const searched = filterRows(
    rows,
    {
      search: "CD 456",
      pay: "all",
      vehicle: "",
      from: "",
      to: "",
    },
    "pending",
  );
  assert.equal(searched.length, 128);
  const unpaid = filterRows(
    rows,
    {
      search: "",
      pay: "outstanding",
      vehicle: "AB 123",
      from: "",
      to: "",
    },
    "pending",
  );
  assert.ok(unpaid.every((row) => row.plate === "AB 123" && outstandingOf(row) > 0));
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

test("toll history mobile headline uses amount not settled due", () => {
  assert.equal(outstandingOf(tollRow), 0);
  assert.equal(mobileCardHeadlineFils("trips", tollRow), 400);
  assert.equal(sumFeedTotal("trips", [tollRow]), 400);
  assert.equal(sumFeedTotal("trips", [tollRow, { ...tollRow, ref: "E-T0", amount: 0, due: 0 }]), 400);
  assert.equal(sumFeedTotal("pending", [tollRow]), 0);
});

test("toll history pay filter keys off charge amount", () => {
  const trips = filterRows(
    [tollRow, { ...tollRow, ref: "E-T-FREE", amount: 0 }],
    { search: "", pay: "paid", vehicle: "", from: "", to: "" },
    "trips",
  );
  assert.equal(trips.length, 1);
  assert.equal(trips[0]?.amount, 0);
});

test("fixture toll rows keep desktop and mobile charge mapping for GH 210", () => {
  const eliteTrips = salikPanelFixture[0]?.snapshot.feeds.trips?.rows ?? [];
  const gh = eliteTrips.find((row) => row.plate === "GH 210" && row.amount === 400);
  assert.ok(gh);
  assert.equal(mobileCardHeadlineFils("trips", gh), 400);
});