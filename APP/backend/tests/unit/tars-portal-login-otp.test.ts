import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { maskInputsInHtml } from "src/tars-worker/browser/evidence";
import { classifyPortalJobError } from "src/tars-worker/retry";

describe("tars portal login otp helpers", () => {
  test("PORTAL_LOGIN_OTP_TIMEOUT is terminal", () => {
    assert.equal(classifyPortalJobError("PORTAL_LOGIN_OTP_TIMEOUT"), "terminal");
  });

  test("evidence masks otp input values", () => {
    const html = '<input name="otp" value="123456">';
    const masked = maskInputsInHtml(html);
    assert.doesNotMatch(masked, /123456/);
  });
});