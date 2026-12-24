import { salikPanelFixture } from "../src/modules/tars-session/salik-panel.fixture.ts";

function pendingRows(prefix, count) {
  return Array.from({ length: count }, (_, i) => ({
    ref: `${prefix}-P${1000 + i}`,
    plate: "AB 123",
    emirate: "دبي",
    at: `2026-12-${String((i % 18) + 1).padStart(2, "0")}T08:15:00.000Z`,
    place: "Al Maktoum Bridge",
    amount: 400 + i * 25,
    due: 400 + i * 25,
    expires: i % 5 === 0 ? "2026-12-21T07:59:59.000Z" : "2026-12-29T07:59:59.000Z",
  }));
}

/** Phase 8 style partial: balance only + unverified violations. */
export const partialPhase8 = [
  {
    companyId: 1,
    code: "ELITE",
    status: "PARTIAL",
    attempted: "2026-12-19T10:00:00.000Z",
    lastSuccessAt: "2026-12-19T10:00:00.000Z",
    feedAvailability: {
      pending: "missing",
      parking: "missing",
      trips: "missing",
      violations: "unverified",
    },
    snapshot: {
      balance: 105_520,
      balanceAt: "2026-12-19T10:00:00.000Z",
      feeds: {
        violations: { checked: "2026-12-19T10:00:00.000Z", warning: "UNVERIFIED", rows: [] },
      },
    },
  },
];

export const partialWithTx = [
  {
    companyId: 1,
    code: "ELITE",
    status: "PARTIAL",
    attempted: "2026-12-19T10:00:00.000Z",
    lastSuccessAt: "2026-12-19T09:00:00.000Z",
    feedAvailability: {
      pending: "available",
      parking: "missing",
      trips: "available",
      violations: "unverified",
    },
    snapshot: {
      balance: 12_300,
      balanceAt: "2026-12-19T10:00:00.000Z",
      feeds: {
        pending: { checked: "2026-12-19T10:00:00.000Z", rows: pendingRows("E", 12) },
        trips: { checked: "2026-12-19T10:00:00.000Z", rows: [] },
        violations: { checked: "2026-12-19T10:00:00.000Z", warning: "UNVERIFIED", rows: [] },
      },
    },
  },
];

export const verifiedEmpty = [
  {
    companyId: 1,
    code: "ELITE",
    status: "OK",
    snapshot: {
      balance: 0,
      feeds: {
        pending: { checked: "2026-12-19T10:00:00.000Z", rows: [] },
        parking: { checked: "2026-12-19T10:00:00.000Z", rows: [] },
        trips: { checked: "2026-12-19T10:00:00.000Z", rows: [] },
        violations: { checked: "2026-12-19T10:00:00.000Z", rows: [] },
      },
    },
  },
];

export const failedSync = [
  {
    companyId: 1,
    code: "ELITE",
    status: "FAILED",
    attempted: "2026-12-19T12:00:00.000Z",
    lastSuccessAt: "2026-12-19T08:00:00.000Z",
    snapshot: salikPanelFixture[0].snapshot,
  },
];

export const fullOk = salikPanelFixture;
export const staleUnique = [salikPanelFixture[1]];