import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classifyPortalJobError } from "src/tars-worker/retry";

describe("tars-worker retry classification", () => {
  it("classifies retryable and terminal codes", () => {
    assert.equal(classifyPortalJobError("PORTAL_BUSY"), "retry");
    assert.equal(classifyPortalJobError("NETWORK_ERROR"), "retry");
    assert.equal(classifyPortalJobError("SELECTOR_NOT_CONFIGURED"), "terminal");
    assert.equal(classifyPortalJobError("EGRESS_BLOCKED"), "terminal");
    assert.equal(classifyPortalJobError("TARS_DRY_RUN"), "terminal");
  });
});