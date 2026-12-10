import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadTarsSelectors, requireSelector } from "src/tars-worker/selectors/load";

describe("tars-worker selectors", () => {
  it("requireSelector throws for placeholders", () => {
    const s = loadTarsSelectors();
    assert.throws(() => requireSelector(s, "loginUsername"), /SELECTOR_NOT_CONFIGURED/);
  });
});