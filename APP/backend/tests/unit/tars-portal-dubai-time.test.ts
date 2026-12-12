import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  dubaiLocalPartsToUtc,
  utcToDubaiPortalParam,
} from "src/modules/integrations/tars-portal/fines/dubai-time";

describe("dubai local to utc", () => {
  test("midnight Dubai maps to previous UTC day 20:00", () => {
    const utc = dubaiLocalPartsToUtc({
      year: 2026,
      month: 6,
      day: 16,
      hour: 0,
      minute: 0,
      second: 0,
    });
    assert.equal(utc.toISOString(), "2026-06-15T20:00:00.000Z");
  });
});

describe("utc to dubai portal param", () => {
  test("pins 2026-12-10 14:00 Dubai", () => {
    assert.equal(
      utcToDubaiPortalParam("2026-12-10T10:00:00.000Z"),
      "2026-12-10T14:00:00+04:00",
    );
  });

  test("round-trips with dubaiLocalPartsToUtc across midnight", () => {
    const dubai = utcToDubaiPortalParam("2026-12-09T21:30:00.000Z");
    assert.equal(dubai, "2026-12-10T01:30:00+04:00");
    const back = dubaiLocalPartsToUtc({
      year: 2026,
      month: 12,
      day: 10,
      hour: 1,
      minute: 30,
    });
    assert.equal(back.toISOString(), "2026-12-09T21:30:00.000Z");
  });

  test("rejects an invalid instant", () => {
    assert.throws(() => utcToDubaiPortalParam("not-a-date"), /invalid instant/);
  });
});