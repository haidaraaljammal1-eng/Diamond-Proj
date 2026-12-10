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

test("rejects payload portalBaseUrl in production", () => {
  process.env.NODE_ENV = "production";
  assert.equal(resolvePortalBaseUrl("UNIQUE", "http://evil.example"), null);
});

test("permits allowlisted test override in non-production", () => {
  process.env.NODE_ENV = "development";
  process.env.TARS_PORTAL_ALLOW_TEST_BASE_URL_OVERRIDE = "true";
  process.env.TARS_PORTAL_TEST_BASE_URL_ALLOWLIST = "127.0.0.1:4242";
  assert.equal(
    resolvePortalBaseUrl("UNIQUE", "http://127.0.0.1:4242/"),
    "http://127.0.0.1:4242",
  );
  assert.equal(resolvePortalBaseUrl("UNIQUE", "http://evil.example"), null);
});