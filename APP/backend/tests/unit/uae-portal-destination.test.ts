import { test } from "node:test";
import assert from "node:assert/strict";
import {
  assertAcceptanceGrantOrigin,
  isExactTrustedTarsOrigin,
  resolveAcceptancePortalBaseUrl,
} from "src/modules/integrations/tars/uae-portal-destination";
import { TARS_REAL_PORTAL_ORIGIN } from "src/tars-worker/selectors/tars-real.registry";

const ORIGIN = TARS_REAL_PORTAL_ORIGIN;

test("acceptance origin must match trusted TARS host exactly", () => {
  assert.equal(isExactTrustedTarsOrigin(ORIGIN), true);
  assert.throws(() => assertAcceptanceGrantOrigin("https://evil.example"), /ORIGIN_NOT_TRUSTED/);
  assert.throws(() => assertAcceptanceGrantOrigin("https://tars.rta.ae.evil"), /ORIGIN_NOT_TRUSTED/);
});

test("resolveAcceptancePortalBaseUrl rejects mismatched payload override", () => {
  process.env.TARS_ELITE_BASE_URL = ORIGIN;
  const bound = resolveAcceptancePortalBaseUrl("ELITE", ORIGIN);
  assert.equal(bound, ORIGIN);
  assert.equal(
    resolveAcceptancePortalBaseUrl("ELITE", ORIGIN, "https://127.0.0.1:9999/fake"),
    null,
  );
  delete process.env.TARS_ELITE_BASE_URL;
});