import { describe, test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { companyId as resolveCompanyId } from "tests/helpers/operating-company";
import { startFakeTarsPortal } from "tests/fixtures/fake-tars-portal/server";
import { buildWorkerDbApp, createDbWorkerTransport } from "src/tars-worker/transport/db.transport";
import { createWorkerRunner } from "src/tars-worker/runner";
import { createWorkerId } from "src/tars-worker/worker-id";
import { shutdownBrowserContexts } from "src/tars-worker/browser/context-manager";
import { createPortalJobQueue } from "src/modules/integrations/tars-portal/portal-job.queue";
import { buildSalikTripXlsx } from "tests/fixtures/fake-tars-portal/build-salik-xlsx";
import { parseSalikExcelBuffer } from "src/modules/integrations/tars-portal/fines/salik-excel.parser";
import { mapSalikTripRow } from "src/modules/integrations/tars-portal/fines/fines.mapper";
import { createTarsFinesIngestService } from "src/modules/integrations/tars-portal/fines/fines.ingest";

const RUN =
  process.env.RUN_INTEGRATION === "true" && Boolean(process.env.TEST_DATABASE_URL);

if (!RUN) {
  test("tars fines ingest skipped", { skip: true });
} else {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;
  process.env.SCHEDULER_ENABLED = "false";
  process.env.TARS_SECRET_KEY =
    process.env.TARS_SECRET_KEY?.trim() || "integration-test-tars-secret-key-32c";
  process.env.TARS_PORTAL_SELECTORS_FILE = path.join(
    __dirname,
    "../fixtures/fake-tars-portal/selectors.json",
  );

  describe("tars fines ingest", { concurrency: false }, () => {
    let app: Awaited<ReturnType<typeof buildWorkerDbApp>>;
    let fake: Awaited<ReturnType<typeof startFakeTarsPortal>>;
    let companyIdNum = 0;
    let vehicleId = 0;
    let contractId = "";
    let testPlate = "";
    const workerId = createWorkerId();

    before(async () => {
      testPlate = `DUBAI A ${Date.now().toString().slice(-5)}`;
      fake = await startFakeTarsPortal();
      const { enableTestPortalBaseUrl } = await import("tests/helpers/portal-test-base-url");
      enableTestPortalBaseUrl(fake.baseUrl);
      enableTestPortalBaseUrl("http://127.0.0.1:9");
      app = await buildWorkerDbApp();
      companyIdNum = await resolveCompanyId(app.prisma, "ELITE");
      const accounts = (await import("src/modules/integrations/tars-portal/portal-account.service"))
        .createPortalAccountService(app.prisma);
      await accounts.upsertAccount(companyIdNum, "SALIK", { enabled: true, dryRun: false });
      const { seedFreshPortalEgress } = await import("tests/helpers/portal-egress-seed");
      await seedFreshPortalEgress(app.prisma, companyIdNum, "SALIK", workerId);
      await accounts.setSessionStatus(companyIdNum, "SALIK", { sessionStatus: "ACTIVE" });
      await accounts.saveSession(companyIdNum, "SALIK", JSON.stringify({ cookies: [], origins: [] }));

      const user = await app.prisma.user.create({
        data: { email: `p6-fines-${Date.now()}@example.test`, status: "ACTIVE" },
      });
      const customer = await app.prisma.customer.create({
        data: { name: "P6 Fines Customer", mobile: `+9715${Date.now()}` },
      });
      const vehicle = await app.prisma.vehicle.create({
        data: {
          companyId: companyIdNum,
          vehicleName: "P6 Salik Vehicle",
          plateNumber: testPlate,
          operationalStatus: "AVAILABLE",
          dailyRate: 200,
        },
      });
      vehicleId = vehicle.id;
      const carOutAt = new Date("2026-06-15T08:00:00.000Z");
      const carInAt = new Date("2026-06-15T18:00:00.000Z");
      const contract = await app.prisma.contract.create({
        data: {
          companyId: companyIdNum,
          contractNumber: `P6-SALIK-${Date.now()}`,
          status: "CLOSED",
          vehicleId,
          customerId: customer.id,
          createdByUserId: user.id,
          priceType: "DAILY",
          rentalDays: 1,
          durationValue: 1,
          durationUnit: "DAY",
          agreedAmount: 300,
          collectionMode: "ELECTRONIC",
          carOut: {
            create: {
              performedByUserId: user.id,
              occurredAt: carOutAt,
              mileageOut: 1,
              fuelOut: "FULL",
            },
          },
          carIn: { create: { occurredAt: carInAt, mileageIn: 2, fuelIn: "FULL" } },
        },
      });
      contractId = contract.id;

      fake.setSalikRows([
        {
          date: "15/06/2026",
          time: "14:30:00",
          plate: testPlate,
          gate: "Al Maktoum",
          direction: "N",
          amount: 4,
        },
      ]);

      await app.prisma.tarsPortalJob.deleteMany({
        where: { kind: { in: ["PULL_SALIK", "PULL_FINES"] } },
      });
    });

    async function runUntilJobSettled(
      runner: ReturnType<typeof createWorkerRunner>,
      jobId: string,
    ) {
      for (let i = 0; i < 15; i += 1) {
        const row = await app.prisma.tarsPortalJob.findUnique({ where: { id: jobId } });
        if (!row || (row.status !== "QUEUED" && row.status !== "RUNNING")) return row;
        await runner.runOnce();
      }
      return app.prisma.tarsPortalJob.findUnique({ where: { id: jobId } });
    }

    after(async () => {
      await shutdownBrowserContexts();
      await fake.close().catch(() => undefined);
      await app.close();
    });

    test("parser ingest is idempotent by externalEventId", async () => {
      const buffer = await buildSalikTripXlsx([
        {
          date: "15/06/2026",
          time: "14:30:00",
          plate: testPlate,
          gate: "Al Maktoum",
          direction: "N",
          amount: 4,
        },
      ]);
      const parsed = await parseSalikExcelBuffer(buffer);
      const observations = parsed.rows
        .map((row) => mapSalikTripRow(row))
        .filter((row): row is NonNullable<typeof row> => row != null);
      const ingest = createTarsFinesIngestService(app);
      const first = await ingest.ingestObservations({
        companyId: companyIdNum,
        portal: "SALIK",
        syncKind: "SALIK",
        observations,
      });
      assert.equal(first.created, 1);
      const liability = await app.prisma.roadLiability.findFirstOrThrow({
        where: { vehicleId, type: "SALIK_TOLL" },
      });
      assert.equal(liability.attributedContractId, contractId);
      const second = await ingest.ingestObservations({
        companyId: companyIdNum,
        portal: "SALIK",
        syncKind: "SALIK",
        observations,
      });
      assert.equal(second.created, 0);
      assert.equal(second.duplicated, 1);
      assert.equal(
        await app.prisma.domainOutboxEvent.count({
          where: { eventType: "road_liability.chargeable", aggregateId: liability.id },
        }),
        1,
      );
    });

    test("PULL_SALIK worker flow ingests from fake portal excel", async () => {
      const queue = createPortalJobQueue(app.prisma);
      const job = await queue.enqueue({
        companyId: companyIdNum,
        portal: "SALIK",
        kind: "PULL_SALIK",
        dedupeKey: `P6-SALIK:${Date.now()}`,
        payload: {
          portalBaseUrl: fake.baseUrl,
          rangeFrom: "2026-06-15T00:00:00.000Z",
          rangeTo: "2026-06-16T00:00:00.000Z",
        },
        availableAt: new Date(0),
      });
      const runner = createWorkerRunner({
        transport: createDbWorkerTransport(app),
        workerId,
        prisma: app.prisma,
        app,
        notify: app.notify,
      });
      const row = await runUntilJobSettled(runner, job.id);
      assert.ok(row);
      assert.equal(row.status, "SUCCEEDED");
      assert.ok(row.result);
    });

    test("failed pull records sync error without advancing lastPulledAt", async () => {
      const { enableTestPortalBaseUrl } = await import("tests/helpers/portal-test-base-url");
      enableTestPortalBaseUrl("http://127.0.0.1:9");
      const stale = new Date("2020-01-01T00:00:00.000Z");
      await app.prisma.tarsFineSyncState.upsert({
        where: { companyId_kind: { companyId: companyIdNum, kind: "SALIK" } },
        create: { companyId: companyIdNum, kind: "SALIK", lastPulledAt: stale },
        update: { lastPulledAt: stale, lastErrorCode: null },
      });
      const queue = createPortalJobQueue(app.prisma);
      const failJob = await queue.enqueue({
        companyId: companyIdNum,
        portal: "SALIK",
        kind: "PULL_SALIK",
        dedupeKey: `P6-FAIL:${Date.now()}`,
        payload: { portalBaseUrl: "http://127.0.0.1:9" },
        maxAttempts: 1,
        availableAt: new Date(0),
      });
      const runner = createWorkerRunner({
        transport: createDbWorkerTransport(app),
        workerId,
        prisma: app.prisma,
        app,
        notify: app.notify,
      });
      const failedRow = await runUntilJobSettled(runner, failJob.id);
      assert.equal(failedRow?.status, "FAILED");
      assert.equal(failedRow.errorCode, "SELECTOR_NOT_CONFIGURED");
      const state = await app.prisma.tarsFineSyncState.findUniqueOrThrow({
        where: { companyId_kind: { companyId: companyIdNum, kind: "SALIK" } },
      });
      assert.equal(state.lastPulledAt?.toISOString(), stale.toISOString());
      assert.equal(state.lastErrorCode, "SELECTOR_NOT_CONFIGURED");
    });
  });
}