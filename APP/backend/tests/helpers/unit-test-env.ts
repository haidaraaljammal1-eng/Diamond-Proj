/**
 * Loaded via `node --import` before unit test files (and inherited by the
 * per-file child processes) so `src/config/env` always parses the same
 * synthetic configuration: no local `.env`, no inherited shell secrets, no
 * provider credentials, and no opt-in integration branches.
 */
import path from "node:path";

const SYNTHETIC = "unit-test-only-configuration-value-0000";

// dotenv/config honours DOTENV_CONFIG_PATH; a missing file loads nothing.
process.env.DOTENV_CONFIG_PATH = path.join(__dirname, "__no_dotenv_for_unit_tests__");
process.env.DOTENV_CONFIG_QUIET = "true";

for (const key of [
  "RUN_INTEGRATION",
  "DIAMOND_INTEGRATION_SUBPROCESS",
  "TEST_DATABASE_URL",
  "STAGE2_DATABASE_URL",
  "DIAMOND_STAGE2_USE_DATABASE_URL",
  "CORS_ORIGINS",
  "WHATSAPP_PROVIDER",
  "WHAPI_TOKEN",
  "WHAPI_CHANNEL_ID",
  "WHAPI_API_URL",
  "WHAPI_CONFIGURE_WEBHOOK",
  "WHAPI_WEBHOOK_SECRET",
  "WHAPI_WEBHOOK_CALLBACK_KEY",
  "WHAPI_TEST_RECIPIENT",
  "ULTRAMSG_TOKEN",
  "ULTRAMSG_INSTANCE_ID",
  "META_APP_SECRET",
  "STRIPE_SECRET_KEY",
  "STRIPE_WEBHOOK_SECRET",
  "PUSHOVER_ENABLED",
  "PUSHOVER_APP_TOKEN",
  "PUSHOVER_USER_KEY",
  "EMAIL_ENABLED",
  "SCHEDULER_ENABLED",
  "PUBLIC_BACKEND_URL",
]) {
  delete process.env[key];
}

process.env.NODE_ENV = "test";
process.env.LOG_LEVEL = "silent";
process.env.SCHEDULER_ENABLED = "false";
// Parsed but never connected to by unit tests; `.invalid` cannot resolve.
process.env.DATABASE_URL = "postgresql://unit-test.invalid:5432/diamond_unit_test?schema=public";
process.env.JWT_ACCESS_SECRET = `${SYNTHETIC}-access`;
process.env.JWT_REFRESH_SECRET = `${SYNTHETIC}-refresh`;
process.env.COOKIE_SECRET = `${SYNTHETIC}-cookie`;
process.env.TWO_FACTOR_ENCRYPTION_KEY = `${SYNTHETIC}-totp`;
