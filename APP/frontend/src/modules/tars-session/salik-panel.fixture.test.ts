import { test } from "node:test";
import assert from "node:assert/strict";
import type { SalikSummary } from "./api/salik.api";

/** Synthetic ELITE + UNIQUE snapshots for staff panel regression. */
export const salikPanelFixture: SalikSummary[] = [
  {
    companyId: 1,
    code: "ELITE",
    status: "OK",
    attempted: "2026-12-19T10:00:00.000Z",
    snapshot: {
      balance: 6300,
      balanceAt: "2026-12-19T10:00:00.000Z",
      feeds: {
        pending: {
          checked: "2026-12-19T10:00:00.000Z",
          rows: [
            {
              ref: "P1",
              plate: "AB 123",
              emirate: "دبي",
              at: "19 ديسمبر 2026",
              place: "Gate",
              amount: 630,
              due: 630,
              expires: "29 ديسمبر 2026",
            },
          ],
        },
        parking: {
          checked: "2026-12-19T10:00:00.000Z",
          rows: [
            {
              ref: "4455",
              plate: "CD 456",
              at: "12 ديسمبر 2026",
              place: "موقف · A1",
              amount: 3550,
              due: 0,
              paid: 3550,
              duration: "2",
            },
          ],
        },
        trips: {
          checked: "2026-12-19T10:00:00.000Z",
          rows: [
            {
              ref: "T1",
              plate: "GH 789",
              emirate: "دبي",
              at: "18 ديسمبر 2026",
              place: "Al Maktoum",
              amount: 400,
              due: 400,
            },
          ],
        },
        violations: { checked: "2026-12-19T10:00:00.000Z", warning: "UNVERIFIED", rows: [] },
      },
    },
  },
  {
    companyId: 2,
    code: "UNIQUE",
    status: "STALE",
    attempted: "2026-12-19T11:00:00.000Z",
    snapshot: {
      balance: 12_000,
      feeds: {
        pending: {
          checked: "2026-12-19T11:00:00.000Z",
          rows: [
            {
              ref: "U-P1",
              plate: "XY 999",
              at: "17 ديسمبر 2026",
              place: "Gate",
              amount: 500,
              due: 500,
              expires: "21 ديسمبر 2026 11:59:59 ص",
            },
          ],
        },
        parking: {
          checked: "2026-12-19T11:00:00.000Z",
          rows: [
            {
              ref: "U-PK",
              plate: "ZZ 1",
              at: "10 ديسمبر 2026",
              place: "موقف",
              amount: 1200,
              due: 1200,
              paid: 0,
            },
          ],
        },
        trips: { checked: "2026-12-19T11:00:00.000Z", warning: "COUNT_MISMATCH", rows: [] },
        violations: { checked: "2026-12-19T11:00:00.000Z", warning: "UNVERIFIED", rows: [] },
      },
    },
  },
];

test("synthetic Salik panel fixture isolates ELITE and UNIQUE feeds", () => {
  assert.equal(salikPanelFixture.length, 2);
  assert.equal(salikPanelFixture[0]?.code, "ELITE");
  assert.equal(salikPanelFixture[1]?.code, "UNIQUE");
  assert.ok(salikPanelFixture[0]?.snapshot.feeds.pending?.rows.length);
  assert.equal(salikPanelFixture[1]?.status, "STALE");
  assert.equal(salikPanelFixture[1]?.snapshot.feeds.trips?.warning, "COUNT_MISMATCH");
  assert.equal(salikPanelFixture[0]?.snapshot.feeds.violations?.warning, "UNVERIFIED");
});