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
      app = await buildWorkerDbApp();
      companyIdNum = await resolveCompanyId(app.prisma, "ELITE");
      const accounts = (await import("src/modules/integrations/tars-portal/portal-account.service"))
        .createPortalAccountService(app.prisma);
      await accounts.upsertAccount(companyIdNum, "SALIK", { enabled: true, dryRun: false });
      await accounts.setSessionStatus(companyIdNum, "SALIK", { sessionStatus: "ACTIVE" });
      await accounts.saveSession(companyIdNum, "SALIK", JSON.stringify({ cookies: [], origins: [] }));

      const user = await app.prisma.user.findFirstOrThrow({ where: { status: "ACTIVE" } });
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

      await app.prisma.tarsPortalJob.deleteMany({ where: { companyId: companyIdNum, portal: "SALIK" } });
    });

    after(async () => {
      await shutdownBrowserContexts();
      await fake.close();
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
      });
      const runner = createWorkerRunner({
        transport: createDbWorkerTransport(app),
        workerId: `${workerId}-salik`,
        prisma: app.prisma,
        app,
        notify: app.notify,
      });
      assert.equal(await runner.runOnce(), true);
      const row = await app.prisma.tarsPortalJob.findUniqueOrThrow({ where: { id: job.id } });
      assert.equal(row.status, "SUCCEEDED");
      assert.ok(row.result);
    });
  });
}