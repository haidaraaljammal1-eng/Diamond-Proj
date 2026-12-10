import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { maskInputsInHtml } from "src/tars-worker/browser/evidence";
import { classifyPortalJobError } from "src/tars-worker/retry";
import {
  accessibleCompanyIdsForTars,
} from "src/modules/integrations/tars-portal/tars-portal-company-access";
import type { AuthUser } from "src/lib/context/auth-context";

describe("tars portal login otp helpers", () => {
  test("PORTAL_LOGIN_OTP_TIMEOUT is terminal", () => {
    assert.equal(classifyPortalJobError("PORTAL_LOGIN_OTP_TIMEOUT"), "terminal");
  });

  test("evidence masks otp input values", () => {
    const html = '<input name="otp" value="123456">';
    const masked = maskInputsInHtml(html);
    assert.doesNotMatch(masked, /123456/);
  });

  test("RBAC listing hides companies without tars permissions", () => {
    const base = { id: 1, email: "u@test", isSystemAdmin: false, permissions: [] } as AuthUser;
    assert.deepEqual(accessibleCompanyIdsForTars(base, [1, 2, 3]), []);
    const operate = {
      ...base,
      permissions: ["tars.operate"],
    } as AuthUser;
    assert.deepEqual(accessibleCompanyIdsForTars(operate, [1, 2]), [1, 2]);
  });
});