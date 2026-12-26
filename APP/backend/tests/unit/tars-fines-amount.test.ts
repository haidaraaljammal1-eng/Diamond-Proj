import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { parseTarsFineAmountAed } from "src/tars-worker/flows/tars-fines.flow";

describe("TARS fines amount parsing", () => {
  test("missing and blank amounts stay missing rather than official zero", () => {
    assert.equal(parseTarsFineAmountAed(null), null);
    assert.equal(parseTarsFineAmountAed(undefined), null);
    assert.equal(parseTarsFineAmountAed(""), null);
    assert.equal(parseTarsFineAmountAed("  "), null);
  });

  test("official zero stays zero and positive whole AED stays integer", () => {
    assert.equal(parseTarsFineAmountAed("0"), 0);
    assert.equal(parseTarsFineAmountAed("400"), 400);
  });

  test("fractional or non-numeric amounts are rejected", () => {
    assert.equal(parseTarsFineAmountAed("4.50"), null);
    assert.equal(parseTarsFineAmountAed("AED 4"), null);
  });
});
