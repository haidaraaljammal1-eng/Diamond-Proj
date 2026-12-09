import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, it } from "node:test";

function readConfig(overrides: Record<string, string> = {}) {
  // No dotenv file, inherited production settings or database connection is needed.
  const testEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !key.startsWith("TARS_") && !key.startsWith("DOTENV_CONFIG_")));
  const dummy = "test-only-configuration-value-000000";
  return spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", `
    const module = await import("./src/modules/integrations/tars-portal/tars-portal.config.ts");
    const api = module.getTarsPortalConfig ? module : module.default;
    const c = api.getTarsPortalConfig();
    console.log(JSON.stringify({ config: c, frozen: Object.isFrozen(c),
      proxy: c.describeProxy(), active: api.isPortalActiveFor("ELITE") }));
  `], { encoding: "utf8", env: { ...testEnv, NODE_ENV: "test",
    DOTENV_CONFIG_PATH: "/dev/null", DATABASE_URL: "postgresql://invalid/haidara_test",
    JWT_ACCESS_SECRET: dummy, JWT_REFRESH_SECRET: dummy, COOKIE_SECRET: dummy,
    TWO_FACTOR_ENCRYPTION_KEY: dummy, EMAIL_ENABLED: "false", PUSHOVER_ENABLED: "false",
    SEED_DEV_ADMIN: "false", ...overrides } });
}

describe("portal config", () => {
  it("defaults disabled, dry-run, and inactive per company", () => {
    const result = readConfig();
    assert.equal(result.status, 0, result.stderr);
    const { config, frozen, active } = JSON.parse(result.stdout);
    assert.equal(config.enabled, false);
    assert.equal(config.requireRenterOtp, false);
    assert.equal(config.finesEnabled, false);
    assert.equal(config.dryRunDefault, true);
    assert.equal(config.expectCountry, "AE");
    assert.equal(config.transport, "db");
    assert.equal(config.concurrency, 1);
    assert.equal(frozen, true);
    assert.equal(active, false);
  });
  it("requires a dedicated key when enabled", () => {
    const missing = readConfig({ TARS_PORTAL_ENABLED: "true" });
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /TARS_SECRET_KEY/);
    const valid = readConfig({ TARS_PORTAL_ENABLED: "true", TARS_SECRET_KEY: "x".repeat(32) });
    assert.equal(valid.status, 0, valid.stderr);
    assert.equal(JSON.parse(valid.stdout).active, false);
  });
  it("validates URL, enum and positive concurrency", () => {
    const invalid: Record<string, string>[] = [
      { TARS_WORKER_TRANSPORT: "invalid" },
      { TARS_PORTAL_PROXY_URL: "not-a-url" },
      { TARS_WORKER_CONCURRENCY: "0" },
      { TARS_WORKER_API_URL: "http://insecure.example.test" },
    ];
    for (const overrides of invalid) {
      assert.notEqual(readConfig(overrides).status, 0);
    }
  });
  it("never serializes proxy credentials", () => {
    const result = readConfig({ TARS_PORTAL_PROXY_URL: "socks5://fake-user:fake-password@proxy.example.test:1080" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).proxy, "proxy.example.test:1080");
    assert.doesNotMatch(result.stdout + result.stderr, /fake-user|fake-password|proxyUrl/);
  });
});
