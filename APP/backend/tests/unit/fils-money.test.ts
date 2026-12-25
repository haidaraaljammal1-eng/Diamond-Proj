import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  formatFilsAsAed,
  normalizeRoadAmountFils,
  aedNumberToFilsExact,
  parseAedDecimalToFils,
  paymentStoredAmountToStripeMinorUnits,
  sumFils,
  wholeAedToFils,
} from "src/modules/money/fils";
import {
  deriveCustomerChargeAdjustment,
  mapRoadLiabilityTypeToReconLineType,
} from "src/modules/contracts/contracts-road-liability-charge";

describe("fils money", () => {
  it("preserves 0, 1, 50, 275, 400, 420, 600, 630, 1250 fils", () => {
    for (const fils of [0, 1, 50, 275, 400, 420, 600, 630, 1250]) {
      assert.equal(normalizeRoadAmountFils(fils), fils);
    }
  });

  it("adds 12.50 + 6.00 + 4.00 AED as 2250 fils", () => {
    assert.equal(sumFils([1250, 600, 400]), 2250);
    assert.equal(formatFilsAsAed(2250), "AED 22.50");
  });

  it("adds 6.30 + 4.20 + 12.50 AED as 2300 fils", () => {
    assert.equal(sumFils([630, 420, 1250]), 2300);
    assert.equal(formatFilsAsAed(2300), "AED 23.00");
  });

  it("converts historical whole AED to fils once", () => {
    assert.equal(wholeAedToFils(4), 400);
    assert.equal(wholeAedToFils(0), 0);
  });

  it("parses decimal AED without rounding to whole dirhams", () => {
    assert.equal(parseAedDecimalToFils("12.50"), 1250);
    assert.equal(parseAedDecimalToFils("4"), 400);
    assert.equal(parseAedDecimalToFils("4.20"), 420);
    assert.equal(parseAedDecimalToFils("6.30"), 630);
    assert.equal(parseAedDecimalToFils("0"), 0);
    assert.equal(parseAedDecimalToFils("0.01"), 1);
    assert.equal(aedNumberToFilsExact(4.2), 420);
    assert.equal(aedNumberToFilsExact(6.3), 630);
    assert.equal(aedNumberToFilsExact(4.199999), null);
  });

  it("does not double-convert fils at the Stripe boundary", () => {
    assert.equal(paymentStoredAmountToStripeMinorUnits("RENTAL", 100), 10000);
    assert.equal(paymentStoredAmountToStripeMinorUnits("ROAD_LIABILITY", 1250), 1250);
    assert.equal(paymentStoredAmountToStripeMinorUnits("ROAD_LIABILITY", 630), 630);
    assert.equal(paymentStoredAmountToStripeMinorUnits("RECONCILIATION", 2250), 2250);
    assert.equal(paymentStoredAmountToStripeMinorUnits("RECONCILIATION", 2300), 2300);
  });

  it("keeps zero as valid history and rejects unavailable amounts", () => {
    assert.equal(normalizeRoadAmountFils(0), 0);
    assert.equal(normalizeRoadAmountFils(null), null);
    assert.equal(normalizeRoadAmountFils(undefined), null);
    assert.equal(normalizeRoadAmountFils(-1), null);
    assert.equal(normalizeRoadAmountFils(1.5), null);
  });

  it("adjusts fractional official amounts in fils", () => {
    assert.deepEqual(
      deriveCustomerChargeAdjustment({ officialAmount: 400, customerChargeAmount: 400 }),
      {
        ok: true,
        officialAmount: 400,
        customerChargeAmount: 400,
        adjustmentAmount: 0,
        adjustmentReason: null,
      },
    );
    assert.equal(
      deriveCustomerChargeAdjustment({
        officialAmount: 400,
        customerChargeAmount: 450,
        adjustmentReason: "Administration fee",
      }).ok,
      true,
    );
  });

  it("never maps parking to VIOLATION", () => {
    assert.equal(mapRoadLiabilityTypeToReconLineType("SALIK_PARKING"), "SALIK_PARKING");
  });
});
