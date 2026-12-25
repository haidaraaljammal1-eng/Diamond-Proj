import { test } from "node:test";
import assert from "node:assert/strict";
import { rowContainsExactAgreement } from "src/tars-worker/flows/lookup-agreement.match";

test("rowContainsExactAgreement rejects substring matches", () => {
  assert.equal(rowContainsExactAgreement("Agreement 1234 closed", "123"), false);
  assert.equal(rowContainsExactAgreement("Agreement 1234 closed", "1234"), true);
  assert.equal(rowContainsExactAgreement(" 1234 ", "1234"), true);
});