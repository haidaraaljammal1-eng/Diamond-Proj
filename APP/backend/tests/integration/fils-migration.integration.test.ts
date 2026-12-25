import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import pg from "pg";
import { assertTestDatabaseUrl } from "tests/helpers/integration-harness";

const RUN =
  process.env.RUN_INTEGRATION === "true" && Boolean(process.env.TEST_DATABASE_URL);

const HIST_SCHEMA = "phase15_hist";

function replayOrder(folders: string[]): string[] {
  const deferred = "20260920012059_multi_company_foundation";
  const before = "20260910190000_gps_multi_provider_foundation";
  const order: string[] = [];
  for (const folder of folders) {
    if (folder === deferred) continue;
    if (folder === before) order.push(deferred);
    order.push(folder);
  }
  return order;
}

function psqlBin(): string {
  if (process.env.PSQL_PATH?.trim()) return process.env.PSQL_PATH.trim();
  if (process.platform === "win32") {
    return "C:\\Program Files\\PostgreSQL\\12\\bin\\psql.exe";
  }
  return "psql";
}

function applySqlFile(url: string, file: string): void {
  execFileSync(
    psqlBin(),
    ["-d", url, "-v", "ON_ERROR_STOP=1", "-f", file],
    {
      env: {
        ...process.env,
        PGOPTIONS: `-c search_path=${HIST_SCHEMA},public`,
      },
      stdio: "pipe",
    },
  );
}

if (!RUN) {
  test("fils migration skipped", { skip: true });
} else {
  test("converts synthetic historical whole-AED rows to fils once", async () => {
    const url = process.env.TEST_DATABASE_URL!;
    assertTestDatabaseUrl(url);
    const parsed = new URL(url);
    assert.equal(parsed.port || "5432", "5435");

    const client = new pg.Client({ connectionString: url });
    await client.connect();
    try {
      await client.query(`DROP SCHEMA IF EXISTS ${HIST_SCHEMA} CASCADE`);
      await client.query(`CREATE SCHEMA ${HIST_SCHEMA}`);
      await client.query("CREATE EXTENSION IF NOT EXISTS pgcrypto");
      await client.query(`SET search_path TO ${HIST_SCHEMA}, public`);

      const migrationsDir = path.join(process.cwd(), "prisma", "migrations");
      const folders = readdirSync(migrationsDir)
        .filter((name) => name !== "migration_lock.toml")
        .sort();
      const phase15 = "20261225120000_road_liability_fils_parking";
      assert.ok(folders.includes(phase15));

      for (const folder of replayOrder(folders)) {
        if (folder === phase15) continue;
        applySqlFile(url, path.join(migrationsDir, folder, "migration.sql"));
      }

      const liability = await client.query<{ id: string }>(
        `INSERT INTO road_liabilities (
           id, type, "occurredAt", amount, currency, "confirmationStatus",
           "attributionStatus", "collectionStatus", "createdAt", "updatedAt"
         ) VALUES (
           '11111111-1111-4111-8111-111111111111', 'SALIK_TOLL', NOW(), 4, 'AED',
           'CONFIRMED', 'UNMATCHED', 'NOT_READY', NOW(), NOW()
         ) RETURNING id`,
      );
      await client.query(
        `INSERT INTO road_liability_observations (
           id, "sourceKey", authoritative, "ingestionFingerprint", "eventType",
           "occurredAt", amount, currency, "liabilityId", "receivedAt", "createdAt"
         ) VALUES (
           '22222222-2222-4222-8222-222222222222', 'SALIK', true, 'hist-fils-obs',
           'SALIK_TOLL', NOW(), 4, 'AED', $1, NOW(), NOW()
         )`,
        [liability.rows[0]!.id],
      );
      await client.query(
        `INSERT INTO financial_ledger_entries (
           id, kind, "sourceType", "sourceId", "dedupeKey", amount, currency, "occurredAt", "createdAt"
         ) VALUES (
           '33333333-3333-4333-8333-333333333333', 'RENTAL_PAYMENT', 'CONTRACT_PAYMENT',
           'hist-pay', 'hist-ledger', 100, 'AED', NOW(), NOW()
         )`,
      );

      applySqlFile(url, path.join(migrationsDir, phase15, "migration.sql"));

      const convertedLiability = await client.query<{ amount: number }>(
        `SELECT amount FROM road_liabilities WHERE id = '11111111-1111-4111-8111-111111111111'`,
      );
      const convertedObservation = await client.query<{ amount: number }>(
        `SELECT amount FROM road_liability_observations WHERE id = '22222222-2222-4222-8222-222222222222'`,
      );
      const convertedLedger = await client.query<{ amount: number }>(
        `SELECT amount FROM financial_ledger_entries WHERE id = '33333333-3333-4333-8333-333333333333'`,
      );
      assert.equal(convertedLiability.rows[0]!.amount, 400);
      assert.equal(convertedObservation.rows[0]!.amount, 400);
      assert.equal(convertedLedger.rows[0]!.amount, 10000);

      const parkingEnum = await client.query<{ exists: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM pg_enum e
           JOIN pg_type t ON t.oid = e.enumtypid
           JOIN pg_namespace n ON n.oid = t.typnamespace
           WHERE n.nspname = '${HIST_SCHEMA}'
             AND t.typname = 'RoadLiabilityType'
             AND e.enumlabel = 'SALIK_PARKING'
         ) AS exists`,
      );
      assert.equal(parkingEnum.rows[0]!.exists, true);
    } finally {
      await client.query(`DROP SCHEMA IF EXISTS ${HIST_SCHEMA} CASCADE`).catch(() => undefined);
      await client.end();
    }
  });
}
