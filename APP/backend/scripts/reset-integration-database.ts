/**
 * Clears all rows from the disposable integration database, then re-runs the base seed.
 * Refuses to run unless TEST_DATABASE_URL targets haidara_test exactly.
 */
import pg from "pg";
import { assertTestDatabaseUrl } from "../tests/helpers/integration-harness";

const url = process.env.TEST_DATABASE_URL ?? "";
if (!url) {
  console.error("TEST_DATABASE_URL is required");
  process.exit(1);
}
assertTestDatabaseUrl(url);
process.env.DATABASE_URL = url;

// Disposable haidara_test integration suites expect the seeded dev admin account.
// Never affects production seed (assertTestDatabaseUrl above refuses non-test DBs).
process.env.SEED_DEV_ADMIN = "true";
process.env.DEV_ADMIN_EMAIL = process.env.DEV_ADMIN_EMAIL?.trim() || "admin@diamond.test";
process.env.DEV_ADMIN_PASSWORD = process.env.DEV_ADMIN_PASSWORD?.trim() || "Diamond123!";

/** Serialize integration resets on one dedicated PG session so parallel prepares cannot collide. */
const INTEGRATION_RESET_LOCK_KEY = 0x48414944; // "HAID"

async function truncateIntegrationDatabase(client: pg.Client): Promise<void> {
  const tables = await client.query<{ tablename: string }>(`
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
      AND tablename <> '_prisma_migrations'
    ORDER BY tablename
  `);
  if (tables.rows.length === 0) return;
  const quoted = tables.rows
    .map((row) => `"${row.tablename.replace(/"/g, '""')}"`)
    .join(", ");
  await client.query(`TRUNCATE TABLE ${quoted} RESTART IDENTITY CASCADE`);
}

function isRetryableSeedError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /deadlock|could not obtain lock|connection terminated|foreign key constraint|P2003/i.test(
    message,
  );
}

async function seedWithRetry(maxAttempts = 3): Promise<void> {
  const { runBaseSeed } = await import("../prisma/seed/index");
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await runBaseSeed();
      if (attempt > 1) {
        console.log(`Base seed succeeded on attempt ${attempt}`);
      }
      return;
    } catch (error) {
      lastError = error;
      if (!isRetryableSeedError(error) || attempt === maxAttempts) {
        throw error;
      }
      console.warn(`Base seed attempt ${attempt} failed (retryable); retrying...`);
      await new Promise((resolve) => setTimeout(resolve, attempt * 500));
    }
  }
  throw lastError;
}

async function main(): Promise<void> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(`SELECT pg_advisory_lock($1)`, [INTEGRATION_RESET_LOCK_KEY]);
    try {
      await truncateIntegrationDatabase(client);
      await seedWithRetry();
    } finally {
      await client.query(`SELECT pg_advisory_unlock($1)`, [INTEGRATION_RESET_LOCK_KEY]);
    }
    console.log("Integration database reset complete (haidara_test).");
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
