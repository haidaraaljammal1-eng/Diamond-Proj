import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  areTarsLiveSelectorsConfigured,
  loadTarsSelectors,
  requireSelector,
} from "src/tars-worker/selectors/load";
import { unverifiedRealSelectorKeys } from "src/tars-worker/selectors/tars-real.registry";

describe("tars-worker selectors", () => {
  it("loads real portal candidates and flags remaining placeholders", () => {
    const prior = process.env.TARS_PORTAL_SELECTORS_FILE;
    delete process.env.TARS_PORTAL_SELECTORS_FILE;
    try {
      assert.equal(areTarsLiveSelectorsConfigured(), true);
      const s = loadTarsSelectors();
      assert.equal(requireSelector(s, "loginUsername"), "role:textbox|Enter your username|");
      for (const key of unverifiedRealSelectorKeys()) {
        const value = s[key];
        if (!value || value === "PLACEHOLDER_PENDING_SCREENSHOTS") {
          assert.throws(() => requireSelector(s, key), /SELECTOR_NOT_CONFIGURED/);
        }
      }
    } finally {
      if (prior) process.env.TARS_PORTAL_SELECTORS_FILE = prior;
      else delete process.env.TARS_PORTAL_SELECTORS_FILE;
    }
  });
});