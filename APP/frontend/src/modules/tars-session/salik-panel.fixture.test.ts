import { test } from "node:test";
import assert from "node:assert/strict";
import type { SalikRecord, SalikSummary } from "./api/salik.api";

const plates = ["AB 123", "CD 456", "EF 778", "GH 210", "JK 904", "LM 331"];
const places = [
  "بوابة الشيخ زايد — المسار الشمالي الطويل",
  "Al Maktoum Bridge northbound plaza",
  "موقف الواجهة البحرية · قطاع المواقف المدفوع B12",
  "Gate",
];

function isoFrom(base: string, index: number, stepMinutes: number) {
  return new Date(Date.parse(base) + index * stepMinutes * 60_000).toISOString();
}

function pendingRows(prefix: string, count: number): SalikRecord[] {
  return Array.from({ length: count }, (_, i) => ({
    ref: `${prefix}-P${1000 + i}`,
    plate: plates[i % plates.length]!,
    emirate: i % 2 === 0 ? "دبي" : "أبوظبي",
    at: isoFrom("2026-12-01T04:10:00.000Z", i, 95),
    place: places[i % places.length]!,
    amount: 400 + i * 25,
    due: 400 + i * 25,
    expires: i >= count - 8 || i % 7 === 0 ? "2026-12-21T07:59:59.000Z" : "2026-12-29T07:59:59.000Z",
  }));
}

function parkingRows(prefix: string, count: number): SalikRecord[] {
  return Array.from({ length: count }, (_, i) => {
    const unpaid = i % 2 === 1;
    const amount = 1500 + i * 50;
    const at = isoFrom("2026-12-02T07:00:00.000Z", i, 380);
    const duration =
      i % 3 === 0 ? "2 ساعات" : i % 3 === 1 ? String(1 + (i % 5)) : "45 دقيقة";
    return {
      ref: `${prefix}-PK${2000 + i}`,
      plate: plates[i % plates.length]!,
      at,
      place: places[(i + 2) % places.length]!,
      amount,
      due: unpaid ? amount : 0,
      paid: unpaid ? 0 : amount,
      duration,
      service: unpaid ? "مواقف عامة" : "مواقف مدفوعة مسبقاً",
      entryAt: isoFrom("2026-12-02T05:00:00.000Z", i, 380),
      exitAt: at,
      cardNumber: unpaid ? undefined : `****${1000 + i}`,
    };
  });
}

function tripRows(prefix: string, count: number): SalikRecord[] {
  return Array.from({ length: count }, (_, i) => ({
    ref: `${prefix}-T${3000 + i}`,
    plate: plates[i % plates.length]!,
    emirate: "دبي",
    at: isoFrom("2026-12-03T12:20:00.000Z", i, 210),
    place: places[i % places.length]!,
    amount: i % 17 === 3 ? 0 : 400,
    due: 0,
    direction: i % 2 === 0 ? "شمال" : "جنوب",
  }));
}

/** Synthetic ELITE + UNIQUE snapshots for staff panel regression. */
export const salikPanelFixture: SalikSummary[] = [
  {
    companyId: 1,
    code: "ELITE",
    status: "OK",
    attempted: "2026-12-19T10:00:00.000Z",
    lastSuccessAt: "2026-12-19T10:00:00.000Z",
    feedAvailability: {
      pending: "available",
      parking: "available",
      trips: "available",
      violations: "unverified",
    },
    snapshot: {
      balance: 6300,
      balanceAt: "2026-12-19T10:00:00.000Z",
      feeds: {
        pending: {
          checked: "2026-12-19T10:00:00.000Z",
          rows: pendingRows("E", 256),
        },
        parking: {
          checked: "2026-12-19T10:00:00.000Z",
          rows: parkingRows("E", 24),
        },
        trips: {
          checked: "2026-12-19T10:00:00.000Z",
          rows: tripRows("E", 40),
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
    lastSuccessAt: "2026-12-19T08:00:00.000Z",
    snapshot: {
      balance: 12_000,
      balanceAt: "2026-12-19T11:00:00.000Z",
      feeds: {
        pending: {
          checked: "2026-12-19T11:00:00.000Z",
          rows: pendingRows("U", 18),
        },
        parking: {
          checked: "2026-12-19T11:00:00.000Z",
          rows: parkingRows("U", 12),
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
  assert.equal(salikPanelFixture[0]?.snapshot.feeds.pending?.rows.length, 256);
  assert.ok((salikPanelFixture[0]?.snapshot.feeds.trips?.rows.length ?? 0) >= 20);
  assert.equal(salikPanelFixture[1]?.status, "STALE");
  assert.equal(salikPanelFixture[1]?.snapshot.feeds.trips?.warning, "COUNT_MISMATCH");
  assert.equal(salikPanelFixture[0]?.snapshot.feeds.violations?.warning, "UNVERIFIED");
  assert.ok(
    salikPanelFixture[0]?.snapshot.feeds.pending?.rows.every((row) => row.ref.startsWith("E-")),
  );
  assert.ok(
    salikPanelFixture[1]?.snapshot.feeds.pending?.rows.every((row) => row.ref.startsWith("U-")),
  );
});
