import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatFilsAsAed, parseAedInputToFils, parseWholeAedInput } from "./fils-money.ts";

describe("fils display", () => {
  it("formats exact fractional AED", () => {
    assert.equal(formatFilsAsAed(0), "AED 0.00");
    assert.equal(formatFilsAsAed(1), "AED 0.01");
    assert.equal(formatFilsAsAed(50), "AED 0.50");
    assert.equal(formatFilsAsAed(275), "AED 2.75");
    assert.equal(formatFilsAsAed(400), "AED 4.00");
    assert.equal(formatFilsAsAed(420), "AED 4.20");
    assert.equal(formatFilsAsAed(600), "AED 6.00");
    assert.equal(formatFilsAsAed(630), "AED 6.30");
    assert.equal(formatFilsAsAed(1250), "AED 12.50");
    assert.equal(formatFilsAsAed(2250), "AED 22.50");
    assert.equal(formatFilsAsAed(2300), "AED 23.00");
  });

  it("parses staff AED input into fils", () => {
    assert.equal(parseAedInputToFils("12.50"), 1250);
    assert.equal(parseAedInputToFils("4"), 400);
    assert.equal(parseAedInputToFils("4.00"), 400);
    assert.equal(parseAedInputToFils("4.20"), 420);
    assert.equal(parseAedInputToFils("6.30"), 630);
  });

  it("accepts whole AED damage/fuel input and rejects fractional truncation", () => {
    assert.equal(parseWholeAedInput("12"), 12);
    assert.equal(parseWholeAedInput("12.00"), 12);
    assert.equal(parseWholeAedInput("0"), 0);
    assert.equal(parseWholeAedInput("12.50"), null);
    assert.equal(parseWholeAedInput("4.20"), null);
  });
});
