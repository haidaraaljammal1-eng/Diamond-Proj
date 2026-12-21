import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "@prisma/client";

const RUN = process.env.RUN_INTEGRATION === "true" && Boolean(process.env.TEST_DATABASE_URL);
const migrationPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../prisma/migrations/20261221090000_whatsapp_connection_suspension/migration.sql",
);

if (!RUN) {
  test("whatsapp suspension backfill skipped", { skip: true });
} else {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;

  describe("WhatsApp suspension migration backfill", { concurrency: false }, () => {
    let app: FastifyInstance;
    let prisma: PrismaClient;
    const ids: string[] = [];

    before(async () => {
      const { env } = await import("src/config/env");
      if (!/haidara_test(?:\?|$)/.test(env.DATABASE_URL)) {
        throw new Error("suspension backfill requires haidara_test");
      }
      const { buildApp } = await import("src/app");
      app = await buildApp();
      prisma = app.prisma;
    });

    after(async () => {
      if (ids.length > 0) {
        await prisma.whatsAppConnection.deleteMany({ where: { id: { in: ids } } });
      }
      await app.close();
    });

    test("applies the migration backfill predicates to synthetic pre-migration rows", async () => {
      const sql = readFileSync(migrationPath, "utf8");
      assert.match(sql, /ADD COLUMN "suspendedAt"/);
      assert.match(sql, /ADD COLUMN "webhookVerifiedAt"/);
      assert.match(sql, /"provider" = 'WHAPI'/);
      assert.match(sql, /"providerSessionStatus" = 'STANDBY'/);
      assert.match(sql, /"status" <> 'DISCONNECTED'/);
      assert.match(sql, /'REPLACEMENT_INCOMPLETE'/);
      assert.match(sql, /"webhookStatus" = 'ACTIVE'/);

      const checkedAt = new Date("2026-12-01T00:00:00.000Z");
      const validatedAt = new Date("2026-12-02T00:00:00.000Z");
      const standby = await prisma.whatsAppConnection.create({
        data: {
          provider: "WHAPI",
          status: "LINKED",
          providerInstanceId: `backfill-standby-${Date.now()}`,
          providerSessionStatus: "STANDBY",
          providerSessionCheckedAt: checkedAt,
          suspendedAt: null,
          suspendedReason: null,
        },
      });
      const active = await prisma.whatsAppConnection.create({
        data: {
          provider: "WHAPI",
          status: "DISCONNECTED",
          providerInstanceId: `backfill-active-${Date.now()}`,
          webhookStatus: "ACTIVE",
          lastValidatedAt: validatedAt,
          webhookVerifiedAt: null,
          providerSessionStatus: "AUTHENTICATED",
        },
      });
      const leftAlone = await prisma.whatsAppConnection.create({
        data: {
          provider: "WHAPI",
          status: "DISCONNECTED",
          providerInstanceId: `backfill-disconnected-${Date.now()}`,
          providerSessionStatus: "STANDBY",
          suspendedAt: null,
        },
      });
      ids.push(standby.id, active.id, leftAlone.id);

      await prisma.$executeRaw`
        UPDATE "whatsapp_connections"
        SET "suspendedAt" = COALESCE("providerSessionCheckedAt", CURRENT_TIMESTAMP),
            "suspendedReason" = 'REPLACEMENT_INCOMPLETE'
        WHERE "provider" = 'WHAPI'
          AND "providerSessionStatus" = 'STANDBY'
          AND "status" <> 'DISCONNECTED'
          AND "id" = ${standby.id}
      `;
      await prisma.$executeRaw`
        UPDATE "whatsapp_connections"
        SET "webhookVerifiedAt" = COALESCE("lastValidatedAt", "connectedAt", "updatedAt")
        WHERE "webhookStatus" = 'ACTIVE'
          AND "id" = ${active.id}
      `;

      const suspended = await prisma.whatsAppConnection.findUniqueOrThrow({ where: { id: standby.id } });
      assert.equal(suspended.suspendedReason, "REPLACEMENT_INCOMPLETE");
      assert.equal(suspended.suspendedAt?.toISOString(), checkedAt.toISOString());
      const verified = await prisma.whatsAppConnection.findUniqueOrThrow({ where: { id: active.id } });
      assert.equal(verified.webhookVerifiedAt?.toISOString(), validatedAt.toISOString());
      const untouched = await prisma.whatsAppConnection.findUniqueOrThrow({ where: { id: leftAlone.id } });
      assert.equal(untouched.suspendedAt, null);
      assert.equal(untouched.suspendedReason, null);
    });
  });
}
