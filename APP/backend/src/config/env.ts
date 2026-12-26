import { z } from "zod";
import "dotenv/config";
import {
  AI_VISION_PROVIDER_IDS,
  LEGACY_UNCONFIGURED_AI_VISION_VALUES,
} from "src/modules/vision-ai/vision-ai.constants";

/**
 * Environment validation. Startup FAILS FAST when a required variable is
 * missing or invalid. No production security value is hardcoded in business
 * code — everything security-relevant is sourced from here.
 */

const csv = (value: string): string[] =>
  value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

/** Env booleans: only "true"/"1" are truthy. `z.coerce.boolean` is unsafe here. */
const envBool = (def: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === "" ? def : v === "true" || v === "1"));

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    // Development-only provider substitution. Routes are not registered in production.
    DIAMOND_SIMULATION_ENABLED: z.string().optional().transform((value) => value === "true"),
    PORT: z.coerce.number().int().positive().default(3000),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info"),

    DATABASE_URL: z.string().optional().default(""),
    /** True on the UAE worker container (no local Postgres). Allows empty DATABASE_URL when transport=http. */
    TARS_WORKER_STANDALONE: envBool(false),

    JWT_ACCESS_SECRET: z.string().min(32, "JWT_ACCESS_SECRET must be at least 32 chars"),
    JWT_REFRESH_SECRET: z
      .string()
      .min(32, "JWT_REFRESH_SECRET must be at least 32 chars"),
    COOKIE_SECRET: z.string().min(32, "COOKIE_SECRET must be at least 32 chars"),
    // Unset follows NODE_ENV: secure cookies in production. Set "false" only for
    // an HTTP staging box that is not exposed to browsers on the public internet.
    COOKIE_SECURE: z.enum(["true", "false", "1", "0"]).optional(),
    // Dedicated key for TOTP secrets at rest. Deliberately NOT derived from
    // COOKIE_SECRET: rotating a cookie/session secret must not lock every user
    // out of their authenticator.
    TWO_FACTOR_ENCRYPTION_KEY: z
      .string()
      .min(32, "TWO_FACTOR_ENCRYPTION_KEY must be at least 32 chars"),

    ACCESS_TOKEN_TTL: z.coerce.number().int().positive().default(604800),
    REFRESH_TOKEN_TTL: z.coerce.number().int().positive().default(2592000),
    ACCOUNT_SETUP_TOKEN_TTL: z.coerce.number().int().positive().default(86400),
    PASSWORD_RESET_TOKEN_TTL: z.coerce.number().int().positive().default(3600),
    // Lifetime of the post-password, pre-2FA login challenge.
    TWO_FACTOR_CHALLENGE_TTL: z.coerce.number().int().positive().default(300),
    // How long a started-but-unconfirmed enrolment stays valid.
    TWO_FACTOR_SETUP_TTL: z.coerce.number().int().positive().default(600),
    // Per-challenge verification attempts before the challenge is burned.
    TWO_FACTOR_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
    TWO_FACTOR_RECOVERY_CODE_COUNT: z.coerce.number().int().positive().default(10),
    // Shown as the account issuer inside the user's authenticator app.
    TWO_FACTOR_ISSUER: z.string().trim().min(1).default("Enterprise Starter"),

    CORS_ORIGINS: z.string().default("").transform(csv),
    FRONTEND_URL: z.string().default("http://localhost:5173"),
    /** Staff contract PDF render page (Playwright). Local Next dev defaults to :3100. */
    CONTRACT_PDF_FRONTEND_BASE_URL: z.string().default("http://127.0.0.1:3100"),
    CONTRACT_PDF_LOCALE: z.enum(["en", "ar"]).default("en"),

    // In-process distribution scheduler (see src/plugins/scheduler.ts). ON by
    // default so a single-container deployment drives the automatic flow with no
    // separate worker. Set to false on API replicas ONLY when a dedicated
    // dedicated background worker process runs the cycles instead.
    SCHEDULER_ENABLED: envBool(true),
    SCHEDULER_POLL_MS: z.coerce.number().int().positive().default(30_000),

    // Shared WhatsApp media file cleanup (168h retention). Runs inside the API
    // process: on startup + every 24h when SCHEDULER_ENABLED=false; otherwise the
    // background scheduler drives the same cycle on its poll interval.
    WHATSAPP_MEDIA_CLEANUP_ENABLED: envBool(true),
    WHATSAPP_MEDIA_CLEANUP_INTERVAL_MS: z.coerce
      .number()
      .int()
      .positive()
      .default(24 * 60 * 60 * 1000),

    RATE_LIMIT_GLOBAL_MAX: z.coerce.number().int().positive().default(100),
    RATE_LIMIT_GLOBAL_WINDOW: z.coerce.number().int().positive().default(60000),
    RATE_LIMIT_AUTH_MAX: z.coerce.number().int().positive().default(5),
    RATE_LIMIT_AUTH_WINDOW: z.coerce.number().int().positive().default(60000),

    FILE_STORAGE_DIR: z.string().default("./uploads"),
    MAX_UPLOAD_SIZE: z.coerce.number().int().positive().default(5_242_880),
    ALLOWED_UPLOAD_MIME: z
      .string()
      .default("image/png,image/jpeg,application/pdf")
      .transform(csv),

    OFFICE_DISPLAY_NAME: z.string().trim().min(1).default("Diamond Rent Car"),
    // Asia/Dubai (UTC+4, no DST). License expiry uses this offset, not the client clock.
    BUSINESS_TIMEZONE_OFFSET_MINUTES: z.coerce.number().int().default(240),
    // Minimum field confidence for driving-license REVIEW_REQUIRED (legacy env name retained).
    DOCUMENT_OCR_MIN_CONFIDENCE: z.coerce.number().min(0).max(1).default(0.8),
    // Internal Document Engine — Passport Number API (server-only; never expose to frontend).
    PASSPORT_NUMBER_API_URL: z.string().optional().default(""),
    PASSPORT_NUMBER_API_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),
    UAE_DRIVING_LICENSE_API_URL: z
      .string()
      .optional()
      .default("")
      .transform((value) => {
        const trimmed = value.trim();
        if (trimmed) return trimmed;
        if (process.env.NODE_ENV === "development") {
          return "http://127.0.0.1:8020";
        }
        return "";
      }),
    // Crop + OCR + serial queue; B1 live extracts were ~30–90s cold.
    UAE_DRIVING_LICENSE_API_TIMEOUT_MS: z.coerce.number().int().positive().default(120_000),
    /** Playwright/E2E only: honour X-E2E-License-Policy-Date on licence upload. Ignored in production. */
    E2E_ALLOW_LICENSE_POLICY_CLOCK: envBool(false),

    // Legacy Vision AI (Gemini) — rental OCR uses Document Engine; dev/diagnostic scripts only.
    AI_VISION_PROVIDER: z.preprocess(
      (v) =>
        v === undefined ||
        (LEGACY_UNCONFIGURED_AI_VISION_VALUES as readonly unknown[]).includes(v)
          ? "unconfigured"
          : v,
      z.enum(AI_VISION_PROVIDER_IDS),
    ),
    GEMINI_API_KEY: z.string().optional().default(""),
    GEMINI_MODEL: z.string().trim().min(1).default("gemini-3.8-flash"),
    PAYMENT_PROVIDER: z.enum(["none", "stripe"]).default("none"),
    STRIPE_SECRET_KEY: z.string().optional().default(""),
    STRIPE_WEBHOOK_SECRET: z.string().optional().default(""),
    STRIPE_PUBLISHABLE_KEY: z.string().optional().default(""),
    // Pre-STRIPE-4 hosted card-setup flow. Normal Public Rental uses pay-time consent instead.
    LEGACY_CARD_LINK_ENABLED: envBool(false),
    // Phase 15C Salik financial ingest. Default off. Observations only; no charging.
    SALIK_FINANCIAL_INGEST_ENABLED: envBool(false),
    // Phase 15D automatic liability attachment. Requires ingest. Default off.
    SALIK_FINANCIAL_ATTACH_ENABLED: envBool(false),

    // TARS integration — global intent flag. Per-company namespaces are
    // TARS_UNIQUE_* and TARS_ELITE_* (separate credentials, no fallback).
    // Empty values keep runtime fail-closed until a real adapter exists.
    TARS_ENABLED: envBool(false),
    TARS_PORTAL_ENABLED: envBool(false),
    TARS_PORTAL_FINES_ENABLED: envBool(false),
    TARS_FINES_PULL_INTERVAL_HOURS: z.coerce.number().int().positive().default(3),
    TARS_LIFECYCLE_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(30_000),
    TARS_PORTAL_ALLOW_TEST_BASE_URL_OVERRIDE: envBool(false),
    /** Comma-separated hosts (e.g. 127.0.0.1:9) permitted for job payload portalBaseUrl in non-production. */
    TARS_PORTAL_TEST_BASE_URL_ALLOWLIST: z.string().optional().default(""),
    TARS_PORTAL_DRY_RUN_DEFAULT: envBool(true),
    TARS_PORTAL_PROXY_URL: z.string().url().or(z.literal("")).optional().default(""),
    TARS_EGRESS_EXPECT_COUNTRY: z.string().regex(/^[A-Z]{2}$/).default("AE"),
    TARS_WORKER_TRANSPORT: z.enum(["db", "http"]).default("db"),
    TARS_WORKER_API_URL: z.string().url().or(z.literal("")).optional().default(""),
    TARS_WORKER_API_KEY: z.string().optional().default(""),
    TARS_WORKER_CONCURRENCY: z.coerce.number().int().positive().default(1),
    /** Optional comma-separated client IPs allowed to call /api/v1/tars-worker (empty = any). */
    TARS_WORKER_API_IP_ALLOWLIST: z.string().optional().default(""),
    TARS_SECRET_KEY: z.string().optional().default(""),
    TARS_UNIQUE_ENABLED: z.string().optional().default(""),
    TARS_UNIQUE_BASE_URL: z.string().optional().default(""),
    TARS_UNIQUE_AUTH_URL: z.string().optional().default(""),
    TARS_UNIQUE_AGENCY_DID: z.string().optional().default(""),
    TARS_UNIQUE_CLIENT_ID: z.string().optional().default(""),
    TARS_UNIQUE_CLIENT_SECRET: z.string().optional().default(""),
    TARS_UNIQUE_API_VERSION: z.string().optional().default(""),
    TARS_UNIQUE_TIMEOUT_MS: z.string().optional().default(""),
    TARS_UNIQUE_STATUS_POLL_INTERVAL_MS: z.string().optional().default(""),
    TARS_ELITE_ENABLED: z.string().optional().default(""),
    TARS_ELITE_BASE_URL: z.string().optional().default(""),
    TARS_ELITE_AUTH_URL: z.string().optional().default(""),
    TARS_ELITE_AGENCY_DID: z.string().optional().default(""),
    TARS_ELITE_CLIENT_ID: z.string().optional().default(""),
    TARS_ELITE_CLIENT_SECRET: z.string().optional().default(""),
    TARS_ELITE_API_VERSION: z.string().optional().default(""),
    TARS_ELITE_TIMEOUT_MS: z.string().optional().default(""),
    TARS_ELITE_STATUS_POLL_INTERVAL_MS: z.string().optional().default(""),

    // GPS Operations. There is no official GPS vendor yet, so GPS_ENABLED is
    // intent only — runtime always uses GpsUnconfiguredProvider until a real
    // adapter exists. Do not add vendor URL/key env vars here.
    GPS_ENABLED: envBool(false),
    GPS_OFFLINE_AFTER_MINUTES: z.coerce.number().int().positive().default(10),
    /** Display motion (moving/idle/parked) freshness — independent of connectivity offline. */
    GPS_MOTION_STALE_AFTER_MINUTES: z.coerce.number().int().positive().default(2),
    GPS_MOVING_SPEED_THRESHOLD_KPH: z.coerce.number().min(0).default(3),
    /** Dedicated LIVE_GPS fleet sync interval (independent of SCHEDULER_POLL_MS). */
    LIVE_GPS_SYNC_CADENCE_MS: z.coerce.number().int().positive().default(5_000),
    /** Codespaces staging only: fleet list shows active GPS-bound vehicles (no DB mutation). */
    CODESPACES_GPS_FLEET_PRESENTATION: envBool(false),

    // WhatsApp Cloud API / Embedded Signup. Optional: empty values keep the
    // rest of Diamond usable and WhatsApp mutating endpoints fail closed with
    // WHATSAPP_PROVIDER_NOT_CONFIGURED. META_APP_SECRET is server-only.
    META_APP_ID: z.string().optional().default(""),
    META_APP_SECRET: z.string().optional().default(""),
    // Documented Graph API version from Meta Embedded Signup (v25.0). Overridable.
    META_GRAPH_API_VERSION: z
      .string()
      .regex(/^v\d+\.\d+$/, "META_GRAPH_API_VERSION must look like v25.0")
      .default("v25.0"),
    META_WHATSAPP_CONFIG_ID: z.string().optional().default(""),
    // Server-only Meta webhook verify token (GET hub.verify_token). Never frontend.
    META_WHATSAPP_WEBHOOK_VERIFY_TOKEN: z.string().optional().default(""),

    // Active WhatsApp operational provider. UltraMsg is the current deployment default
    // when configured; Meta Cloud API remains available when selected and configured.
    WHATSAPP_PROVIDER: z.enum(["META_CLOUD_API", "ULTRAMSG", "WHAPI"]).default("META_CLOUD_API"),
    ULTRAMSG_INSTANCE_ID: z.string().optional().default(""),
    ULTRAMSG_API_URL: z.string().optional().default(""),
    ULTRAMSG_TOKEN: z.string().optional().default(""),
    ULTRAMSG_WEBHOOK_CALLBACK_KEY: z.string().optional().default(""),
    ULTRAMSG_CONFIGURE_WEBHOOK: envBool(false),
    ULTRAMSG_TEST_RECIPIENT: z.string().optional().default(""),
    WHAPI_API_URL: z.string().optional().default(""),
    WHAPI_TOKEN: z.string().optional().default(""),
    WHAPI_CHANNEL_ID: z.string().optional().default(""),
    WHAPI_WEBHOOK_SECRET: z.string().optional().default(""),
    WHAPI_WEBHOOK_CALLBACK_KEY: z.string().optional().default(""),
    WHAPI_CONFIGURE_WEBHOOK: envBool(false),
    WHAPI_TEST_RECIPIENT: z.string().optional().default(""),
    /** Private directory for shared WhatsApp files. Empty uses <repo>/var/whatsapp-media. */
    WHATSAPP_MEDIA_ROOT: z.string().optional().default(""),
    /** Enqueue a QUEUED history run after Whapi office connect (no provider calls until started). */
    WHATSAPP_HISTORY_SYNC_ENQUEUE_ON_CONNECT: envBool(true),
    /** When true, RUNNING imports execute automatically (off until live QA). */
    WHATSAPP_HISTORY_SYNC_AUTO_EXECUTE: envBool(false),
    /** Enqueue INCREMENTAL catch-up after connect when checkpoints exist (off until ops approval). */
    WHATSAPP_HISTORY_SYNC_AUTO_INCREMENTAL_ON_CONNECT: envBool(false),
    /** Absolute ffmpeg binary. Empty uses ffmpeg on PATH. Started only for a voice conversion. */
    WHATSAPP_FFMPEG_PATH: z.string().optional().default(""),
    PUBLIC_BACKEND_URL: z.string().optional().default(""),

    EMAIL_ENABLED: envBool(false),
    SMTP_HOST: z.string().optional().default(""),
    SMTP_PORT: z.coerce.number().int().positive().default(587),
    SMTP_SECURE: envBool(false),
    SMTP_USER: z.string().optional().default(""),
    SMTP_PASSWORD: z.string().optional().default(""),
    SMTP_FROM: z.string().default("no-reply@example.com"),
    /**
     * NON-PRODUCTION recipient allowlist (CSV). When set, an outbound email whose
     * recipient is not listed is SKIPPED before the SMTP transport is touched, so
     * a dev/test run against live SMTP credentials cannot mail a real customer.
     *
     * Entries are either a full address ("qa@example.test") or a whole domain
     * ("@example.test"). Matching is case-insensitive.
     *
     * Deliberately inert in production and inert when unset: leaving it empty
     * preserves today's behaviour exactly.
     */
    EMAIL_RECIPIENT_ALLOWLIST: z.string().optional().default("").transform(csv),

    // Pushover outbound notifications (server-only). Real credentials stay in .env only.
    PUSHOVER_ENABLED: envBool(false),
    PUSHOVER_APP_TOKEN: z.string().optional().default(""),
    PUSHOVER_USER_KEY: z.string().optional().default(""),
    /** Shown as Pushover notification title for all Diamond business Pushover alerts. */
    PUSHOVER_NOTIFICATION_TITLE: z.string().trim().min(1).default("Diamond Rent Car"),

    ATTENTION_MONITOR_TIMEZONE: z.string().trim().min(1).default("Asia/Dubai"),
    /**
     * Unified Daily Operations & Receivables digest (09:00 / 14:00 / 19:00 Asia/Dubai).
     * Replaces the five legacy scheduled Pushover monitors when enabled.
     */
    DAILY_OPERATIONS_DIGEST_ENABLED: envBool(false),
    DAILY_OPERATIONS_DIGEST_TIMES: z.string().default("09:00,14:00,19:00"),
    /** @deprecated Prefer DAILY_OPERATIONS_DIGEST_*. Kept for rollback; disabled when digest is on. */
    ATTENTION_MONITOR_ENABLED: envBool(false),
    /** Slot reminders for legacy attention monitor (unused when digest is enabled). */
    ATTENTION_MONITOR_TIMES: z.string().default("09:00,14:00,19:00"),
    /** @deprecated Prefer DAILY_OPERATIONS_DIGEST_*. */
    OVERDUE_RENTAL_MONITOR_ENABLED: envBool(false),
    OVERDUE_RENTAL_MONITOR_TIMES: z.string().default("09:00,14:00,19:00"),
    /** @deprecated Prefer DAILY_OPERATIONS_DIGEST_*. */
    OPEN_RECEIVABLES_REMINDER_ENABLED: envBool(false),
    OPEN_RECEIVABLES_REMINDER_TIMES: z.string().default("10:00,14:00,19:00"),
    /** @deprecated Prefer DAILY_OPERATIONS_DIGEST_*. */
    MAINTENANCE_SCHEDULE_MISSED_MONITOR_ENABLED: envBool(false),
    MAINTENANCE_SCHEDULE_MISSED_MONITOR_TIMES: z.string().default("09:00,14:00,19:00"),
    /** @deprecated Prefer DAILY_OPERATIONS_DIGEST_*. */
    MAINTENANCE_DELAY_MONITOR_ENABLED: envBool(false),
    MAINTENANCE_DELAY_MONITOR_TIMES: z.string().default("09:00,14:00,19:00"),

    SEED_DEV_ADMIN: envBool(false),
    DEV_ADMIN_EMAIL: z.string().default("admin@example.com"),
    DEV_ADMIN_PASSWORD: z.string().optional().default(""),

    /**
     * Functional RBAC V2 route enforcement. Default false — legacy `permissions`
     * remain authoritative until Phase 3 enables this in deployment config.
     */
    FUNCTIONAL_RBAC_V2_ENABLED: envBool(false),
  })
  .superRefine((val, ctx) => {
    // Secret-free HTTP worker (deploy/tars-worker.env.example): a standalone
    // worker on http transport has no DATABASE_URL and needs no TARS_SECRET_KEY.
    const workerHttpOnly = val.TARS_WORKER_STANDALONE && val.TARS_WORKER_TRANSPORT === "http";
    if (!workerHttpOnly && (val.TARS_PORTAL_ENABLED || val.TARS_SECRET_KEY) && val.TARS_SECRET_KEY.trim().length < 32) {
      ctx.addIssue({ code: "custom", path: ["TARS_SECRET_KEY"], message: "TARS_SECRET_KEY must be at least 32 characters when supplied or portal enabled" });
    }
    if (val.NODE_ENV === "production" && val.TARS_SECRET_KEY.includes("replace-with")) {
      ctx.addIssue({ code: "custom", path: ["TARS_SECRET_KEY"], message: "TARS_SECRET_KEY must not be an example placeholder" });
    }
    if (val.TARS_PORTAL_PROXY_URL && !/^(https?|socks5):\/\//i.test(val.TARS_PORTAL_PROXY_URL)) {
      ctx.addIssue({ code: "custom", path: ["TARS_PORTAL_PROXY_URL"], message: "Unsupported proxy protocol" });
    }
    if (val.TARS_WORKER_API_URL) {
      let workerApi: URL | null = null;
      try {
        workerApi = new URL(val.TARS_WORKER_API_URL);
      } catch {
        workerApi = null;
      }
      // Scheme check: HTTPS everywhere; plain HTTP only to loopback hosts and
      // never in production (local dev / colocated worker).
      const workerApiHost = workerApi?.hostname ?? "";
      const workerApiLoopback =
        workerApiHost === "localhost" || workerApiHost === "127.0.0.1" || workerApiHost === "[::1]";
      const workerApiSchemeOk =
        workerApi !== null &&
        (workerApi.protocol === "https:" ||
          (workerApi.protocol === "http:" && workerApiLoopback && val.NODE_ENV !== "production"));
      if (!workerApiSchemeOk) {
        ctx.addIssue({ code: "custom", path: ["TARS_WORKER_API_URL"], message: "Worker API URL must use HTTPS (plain HTTP only to loopback outside production)" });
      }
    }
    if (val.EMAIL_ENABLED && !val.SMTP_HOST) {
      ctx.addIssue({
        code: "custom",
        path: ["SMTP_HOST"],
        message: "SMTP_HOST is required when EMAIL_ENABLED=true",
      });
    }
    if (val.PUSHOVER_ENABLED) {
      if (!val.PUSHOVER_APP_TOKEN.trim()) {
        ctx.addIssue({
          code: "custom",
          path: ["PUSHOVER_APP_TOKEN"],
          message: "PUSHOVER_APP_TOKEN is required when PUSHOVER_ENABLED=true",
        });
      }
      if (!val.PUSHOVER_USER_KEY.trim()) {
        ctx.addIssue({
          code: "custom",
          path: ["PUSHOVER_USER_KEY"],
          message: "PUSHOVER_USER_KEY is required when PUSHOVER_ENABLED=true",
        });
      }
    }
    if (val.NODE_ENV === "production") {
      for (const key of [
        "JWT_ACCESS_SECRET",
        "JWT_REFRESH_SECRET",
        "COOKIE_SECRET",
        "TWO_FACTOR_ENCRYPTION_KEY",
      ] as const) {
        if (val[key].includes("replace-with")) {
          ctx.addIssue({
            code: "custom",
            path: [key],
            message: `${key} still uses the example placeholder value in production`,
          });
        }
      }
      if (val.CORS_ORIGINS.includes("*")) {
        ctx.addIssue({
          code: "custom",
          path: ["CORS_ORIGINS"],
          message: 'CORS_ORIGINS must not contain "*" in production',
        });
      }
      if (val.SEED_DEV_ADMIN) {
        ctx.addIssue({
          code: "custom",
          path: ["SEED_DEV_ADMIN"],
          message: "SEED_DEV_ADMIN must be false in production",
        });
      }
      if (val.E2E_ALLOW_LICENSE_POLICY_CLOCK) {
        ctx.addIssue({
          code: "custom",
          path: ["E2E_ALLOW_LICENSE_POLICY_CLOCK"],
          message: "E2E_ALLOW_LICENSE_POLICY_CLOCK must be false in production",
        });
      }
    }
    if (val.SEED_DEV_ADMIN && !val.DEV_ADMIN_PASSWORD) {
      ctx.addIssue({
        code: "custom",
        path: ["DEV_ADMIN_PASSWORD"],
        message: "DEV_ADMIN_PASSWORD is required when SEED_DEV_ADMIN=true",
      });
    }
    if (val.NODE_ENV === "production" && val.META_WHATSAPP_WEBHOOK_VERIFY_TOKEN.includes("replace-with")) {
      ctx.addIssue({
        code: "custom",
        path: ["META_WHATSAPP_WEBHOOK_VERIFY_TOKEN"],
        message: "META_WHATSAPP_WEBHOOK_VERIFY_TOKEN still uses the example placeholder value in production",
      });
    }
    if (val.NODE_ENV === "production" && val.ULTRAMSG_TOKEN.includes("replace-with")) {
      ctx.addIssue({
        code: "custom",
        path: ["ULTRAMSG_TOKEN"],
        message: "ULTRAMSG_TOKEN still uses the example placeholder value in production",
      });
    }
    if (val.NODE_ENV === "production" && val.WHAPI_TOKEN.includes("replace-with")) {
      ctx.addIssue({
        code: "custom",
        path: ["WHAPI_TOKEN"],
        message: "WHAPI_TOKEN still uses the example placeholder value in production",
      });
    }
    if (!workerHttpOnly && !val.DATABASE_URL?.trim()) {
      ctx.addIssue({
        code: "custom",
        path: ["DATABASE_URL"],
        message: "DATABASE_URL is required unless TARS_WORKER_STANDALONE=true with TARS_WORKER_TRANSPORT=http",
      });
    }
  });

/** Parse env for deployment-template validation (does not exit the process). */
export function safeParseApplicationEnv(source: NodeJS.ProcessEnv = process.env) {
  return EnvSchema.safeParse(source);
}

const parsed = EnvSchema.safeParse(process.env);

if (!parsed.success) {
  const lines = parsed.error.issues.map(
    (issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`,
  );

  console.error(`\nInvalid environment configuration:\n${lines.join("\n")}\n`);
  process.exit(1);
}

export const env = parsed.data;
export type Env = typeof env;

export const isProduction = env.NODE_ENV === "production";
export const isDevelopment = env.NODE_ENV === "development";
export const isTest = env.NODE_ENV === "test";

/** Secure cookie flag. Explicit COOKIE_SECURE wins; otherwise production is secure. */
export function isCookieSecure(): boolean {
  if (env.COOKIE_SECURE === "true" || env.COOKIE_SECURE === "1") return true;
  if (env.COOKIE_SECURE === "false" || env.COOKIE_SECURE === "0") return false;
  return env.NODE_ENV === "production";
}

/** Runtime gate for legacy card-link routes (tests may set env after module load). */
export function legacyCardLinkEnabled(): boolean {
  const raw = process.env.LEGACY_CARD_LINK_ENABLED;
  if (raw !== undefined && raw !== "") {
    return raw === "true" || raw === "1";
  }
  return env.LEGACY_CARD_LINK_ENABLED;
}
