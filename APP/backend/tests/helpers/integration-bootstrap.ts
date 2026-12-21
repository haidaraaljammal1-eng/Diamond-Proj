/**
 * Loaded via `node --import` BEFORE integration test files so `src/config/env`
 * and Prisma never parse a development DATABASE_URL.
 */
import { buildIntegrationProcessEnv } from "./integration-harness";

if (process.env.RUN_INTEGRATION === "true") {
  const env = buildIntegrationProcessEnv(process.env);
  process.env.DATABASE_URL = env.DATABASE_URL!;
  process.env.TEST_DATABASE_URL = env.TEST_DATABASE_URL!;
  process.env.DIAMOND_INTEGRATION_SUBPROCESS = "true";
  // Must run before test files import `src/config/env` (pino-pretty worker breaks inject on Windows).
  process.env.LOG_LEVEL = process.env.LOG_LEVEL ?? "silent";
  process.env.NODE_ENV = process.env.NODE_ENV ?? "test";
  process.env.RATE_LIMIT_AUTH_MAX = process.env.RATE_LIMIT_AUTH_MAX ?? "10000";
  process.env.RATE_LIMIT_GLOBAL_MAX = process.env.RATE_LIMIT_GLOBAL_MAX ?? "100000";
  process.env.TARS_SECRET_KEY =
    process.env.TARS_SECRET_KEY?.trim() || "integration-test-tars-secret-key-32c";
  process.env.TARS_PORTAL_DRY_RUN_DEFAULT =
    process.env.TARS_PORTAL_DRY_RUN_DEFAULT?.trim() || "false";
  process.env.TARS_PORTAL_ENABLED = process.env.TARS_PORTAL_ENABLED ?? "true";
  process.env.TARS_PORTAL_ALLOW_TEST_BASE_URL_OVERRIDE =
    process.env.TARS_PORTAL_ALLOW_TEST_BASE_URL_OVERRIDE ?? "true";
  process.env.PAYMENT_PROVIDER = process.env.PAYMENT_PROVIDER?.trim() || "stripe";
  process.env.STRIPE_SECRET_KEY =
    process.env.STRIPE_SECRET_KEY?.trim() || "sk_test_integration_fake";
  process.env.STRIPE_WEBHOOK_SECRET =
    process.env.STRIPE_WEBHOOK_SECRET?.trim() || "whsec_test";
  process.env.LEGACY_CARD_LINK_ENABLED =
    process.env.LEGACY_CARD_LINK_ENABLED?.trim() || "true";
  process.env.SEED_DEV_ADMIN = "true";
  process.env.DEV_ADMIN_EMAIL = process.env.DEV_ADMIN_EMAIL?.trim() || "admin@diamond.test";
  process.env.DEV_ADMIN_PASSWORD = process.env.DEV_ADMIN_PASSWORD?.trim() || "Diamond123!";
}
