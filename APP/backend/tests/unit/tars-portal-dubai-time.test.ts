import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { dubaiLocalPartsToUtc } from "src/modules/integrations/tars-portal/fines/dubai-time";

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