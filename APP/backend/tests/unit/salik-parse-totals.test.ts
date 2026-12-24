import { test } from "node:test";
import assert from "node:assert/strict";
import { money, parseLabeledOutstandingTotal } from "../../src/tars-worker/salik/parse";

test("parseLabeledOutstandingTotal reads Arabic labeled portal totals", () => {
  assert.equal(parseLabeledOutstandingTotal("إجمالي المبلغ المستحق: 63.00"), 6300);
  assert.equal(parseLabeledOutstandingTotal("إجمالي المبلغ المستحق: ٦٣٫٠٠"), 6300);
  assert.equal(money("12.60"), 1260);
});

test("parseLabeledOutstandingTotal falls back to plain amounts when unlabeled", () => {
  assert.equal(parseLabeledOutstandingTotal("12.60 درهم"), 1260);
});