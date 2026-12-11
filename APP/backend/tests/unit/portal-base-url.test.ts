import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { resolvePortalBaseUrl } from "src/modules/integrations/tars-portal/portal-base-url";

const prev = {
  nodeEnv: process.env.NODE_ENV,
  allow: process.env.TARS_PORTAL_ALLOW_TEST_BASE_URL_OVERRIDE,
  list: process.env.TARS_PORTAL_TEST_BASE_URL_ALLOWLIST,
};

afterEach(() => {
  process.env.NODE_ENV = prev.nodeEnv;
  process.env.TARS_PORTAL_ALLOW_TEST_BASE_URL_OVERRIDE = prev.allow;
  process.env.TARS_PORTAL_TEST_BASE_URL_ALLOWLIST = prev.list;
});

test("ignores unauthorized payload portalBaseUrl in production and uses trusted URL", () => {
  process.env.NODE_ENV = "production";
  const prevUnique = process.env.TARS_UNIQUE_BASE_URL;
  const prevElite = process.env.TARS_ELITE_BASE_URL;
  process.env.TARS_UNIQUE_BASE_URL = "https://unique.portal.example";
  process.env.TARS_ELITE_BASE_URL = "https://elite.portal.example";
  assert.equal(resolvePortalBaseUrl("UNIQUE", "http://evil.example"), "https://unique.portal.example");
  assert.equal(resolvePortalBaseUrl("UNIQUE", undefined), "https://unique.portal.example");
  process.env.TARS_UNIQUE_BASE_URL = prevUnique;
  process.env.TARS_ELITE_BASE_URL = prevElite;
});

test("permits allowlisted test override in non-production", () => {
  process.env.NODE_ENV = "development";
  process.env.TARS_PORTAL_ALLOW_TEST_BASE_URL_OVERRIDE = "true";
  process.env.TARS_PORTAL_TEST_BASE_URL_ALLOWLIST = "127.0.0.1:4242";
  const prevUnique = process.env.TARS_UNIQUE_BASE_URL;
  delete process.env.TARS_UNIQUE_BASE_URL;
  assert.equal(
    resolvePortalBaseUrl("UNIQUE", "http://127.0.0.1:4242/"),
    "http://127.0.0.1:4242",
  );
  assert.equal(resolvePortalBaseUrl("UNIQUE", "http://evil.example"), null);
  process.env.TARS_UNIQUE_BASE_URL = prevUnique;
});