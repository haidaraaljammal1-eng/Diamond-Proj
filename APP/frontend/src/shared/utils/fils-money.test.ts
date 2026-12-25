import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatFilsAsAed, parseAedInputToFils } from "./fils-money.ts";

describe("fils display", () => {
  it("formats exact fractional AED", () => {
    assert.equal(formatFilsAsAed(0), "AED 0.00");
    assert.equal(formatFilsAsAed(1), "AED 0.01");
    assert.equal(formatFilsAsAed(50), "AED 0.50");
    assert.equal(formatFilsAsAed(275), "AED 2.75");
    assert.equal(formatFilsAsAed(400), "AED 4.00");
    assert.equal(formatFilsAsAed(600), "AED 6.00");
    assert.equal(formatFilsAsAed(1250), "AED 12.50");
    assert.equal(formatFilsAsAed(2250), "AED 22.50");
  });

  it("parses staff AED input into fils", () => {
    assert.equal(parseAedInputToFils("12.50"), 1250);
    assert.equal(parseAedInputToFils("4"), 400);
    assert.equal(parseAedInputToFils("4.00"), 400);
  });
});
