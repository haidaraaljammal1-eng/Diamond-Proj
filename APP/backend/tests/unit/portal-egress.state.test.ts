import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isPortalEgressVerified,
  parsePortalEgressConfig,
  PORTAL_EGRESS_MAX_AGE_MS,
} from "src/modules/integrations/tars-portal/portal-egress.state";

test("egress verified within two hours", () => {
  const now = Date.now();
  const cfg = {
    lastSuccessAt: new Date(now - 30 * 60 * 1000).toISOString(),
  };
  assert.equal(isPortalEgressVerified(cfg, now), true);
});

test("stale egress fails verification", () => {
  const now = Date.now();
  const cfg = {
    lastSuccessAt: new Date(now - PORTAL_EGRESS_MAX_AGE_MS - 1000).toISOString(),
  };
  assert.equal(isPortalEgressVerified(cfg, now), false);
});

test("parsePortalEgressConfig tolerates invalid input", () => {
  assert.deepEqual(parsePortalEgressConfig(null), {});
  assert.equal(parsePortalEgressConfig({ lastWorkerId: "w1" }).lastWorkerId, "w1");
});