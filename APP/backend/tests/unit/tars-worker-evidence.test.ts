import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { maskInputsInHtml } from "src/tars-worker/browser/evidence";

describe("tars-worker evidence masking", () => {
  test("masks every input value including sensitive names", () => {
    const html =
      '<input name="username" value="alice"><input type="password" name="password" value="secret-pass">';
    const masked = maskInputsInHtml(html);
    assert.doesNotMatch(masked, /secret-pass/);
    assert.doesNotMatch(masked, /value="alice"/);
    assert.equal((masked.match(/value="\*\*\*"/g) ?? []).length, 2);
  });
});