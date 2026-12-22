import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { safeParseApplicationEnv } from "src/config/env";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../../../..");

const SYNTHETIC_BASE: Record<string, string> = {
  NODE_ENV: "production",
  DATABASE_URL: "postgresql://diamond:synthetic-local-only@127.0.0.1:5432/diamond_staging",
  JWT_ACCESS_SECRET: "synthetic-jwt-access-secret-min-32-chars-long",
  JWT_REFRESH_SECRET: "synthetic-jwt-refresh-secret-min-32-chars-long",
  COOKIE_SECRET: "synthetic-cookie-secret-min-32-chars-long",
  TWO_FACTOR_ENCRYPTION_KEY: "synthetic-two-factor-key-min-32-chars",
  PAYMENT_PROVIDER: "none",
  GPS_ENABLED: "false",
  TARS_ENABLED: "false",
  TARS_PORTAL_ENABLED: "false",
  EMAIL_ENABLED: "false",
  PUSHOVER_ENABLED: "false",
  SCHEDULER_ENABLED: "true",
  SEED_DEV_ADMIN: "false",
};

/** Keys that must be omitted when empty — Zod applies defaults instead of rejecting enums. */
const OMIT_WHEN_EMPTY = new Set([
  "WHATSAPP_PROVIDER",
  "AI_VISION_PROVIDER",
  "PAYMENT_PROVIDER",
  "TARS_WORKER_TRANSPORT",
]);

function parseEnvExample(relativePath: string): Record<string, string> {
  const text = readFileSync(join(repoRoot, relativePath), "utf8");
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const raw = trimmed.slice(eq + 1).trim();
    if (raw === "" && OMIT_WHEN_EMPTY.has(key)) continue;
    out[key] = raw;
  }
  return out;
}

const KEEP_SYNTHETIC = new Set([
  "JWT_ACCESS_SECRET",
  "JWT_REFRESH_SECRET",
  "COOKIE_SECRET",
  "TWO_FACTOR_ENCRYPTION_KEY",
  "DATABASE_URL",
]);

function validateTemplate(name: string, relativePath: string) {
  const overlay = parseEnvExample(relativePath);
  const merged = { ...SYNTHETIC_BASE, ...overlay };
  for (const key of KEEP_SYNTHETIC) {
    merged[key] = SYNTHETIC_BASE[key]!;
  }
  const parsed = safeParseApplicationEnv(merged);
  assert.equal(
    parsed.success,
    true,
    `${name} must parse under production env rules: ${
      parsed.success ? "" : parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")
    }`,
  );
}

test("production.env.example validates with integrations disabled", () => {
  validateTemplate("production", "deploy/production.env.example");
});

test("staging.env.example validates with integrations disabled", () => {
  validateTemplate("staging", "deploy/staging.env.example");
});

test("empty WHATSAPP_PROVIDER is rejected when explicitly set", () => {
  const parsed = safeParseApplicationEnv({
    ...SYNTHETIC_BASE,
    WHATSAPP_PROVIDER: "",
  });
  assert.equal(parsed.success, false);
});

test("omitted WHATSAPP_PROVIDER keeps schema default", () => {
  const parsed = safeParseApplicationEnv({ ...SYNTHETIC_BASE });
  assert.equal(parsed.success, true);
  if (parsed.success) {
    assert.equal(parsed.data.WHATSAPP_PROVIDER, "META_CLOUD_API");
  }
});