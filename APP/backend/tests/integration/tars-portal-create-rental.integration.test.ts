import { describe, test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import { companyId as resolveCompanyId } from "tests/helpers/operating-company";
import { startFakeTarsPortal } from "tests/fixtures/fake-tars-portal/server";
import { buildWorkerDbApp, createDbWorkerTransport } from "src/tars-worker/transport/db.transport";
import { createWorkerRunner } from "src/tars-worker/runner";
import { createWorkerId } from "src/tars-worker/worker-id";
import { shutdownBrowserContexts } from "src/tars-worker/browser/context-manager";
import { createPortalJobQueue } from "src/modules/integrations/tars-portal/portal-job.queue";
import { seedFreshPortalEgress } from "tests/helpers/portal-egress-seed";

const RUN =
  process.env.RUN_INTEGRATION === "true" && Boolean(process.env.TEST_DATABASE_URL);

if (!RUN) {
  test("tars portal create rental skipped", { skip: true });
} else {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;
  process.env.TARS_PORTAL_DRY_RUN_DEFAULT = "false";
  process.env.TARS_PORTAL_SELECTORS_FILE = path.join(
    __dirname,
    "../fixtures/fake-tars-portal/selectors.json",
  );
  process.env.FILE_STORAGE_DIR = mkdtempSync(path.join(os.tmpdir(), "tars-create-rental-evidence-"));

  describe("tars portal create rental flow", { concurrency: false }, () => {
    let app: Awaited<ReturnType<typeof buildWorkerDbApp>>;
    let fake: Awaited<ReturnType<typeof startFakeTarsPortal>>;
    let companyIdNum = 0;
    const workerId = createWorkerId();

    before(async () => {
      fake = await startFakeTarsPortal();
      app = await buildWorkerDbApp();
      companyIdNum = await resolveCompanyId(app.prisma, "ELITE");
      const accounts = (await import("src/modules/integrations/tars-portal/portal-account.service"))
        .createPortalAccountService(app.prisma);
      await accounts.upsertAccount(companyIdNum, "TARS", { enabled: true, dryRun: false });
      await seedFreshPortalEgress(app.prisma, companyIdNum, "TARS");
      await accounts.saveSession(companyIdNum, "TARS", JSON.stringify({ cookies: [], origins: [] }));
      await app.prisma.tarsPortalJob.deleteMany({ where: { companyId: companyIdNum, kind: "CREATE_RENTAL" } });
    });

    after(async () => {
      await shutdownBrowserContexts();
      await fake.close();
      await app.close();
    });

    test("OPEN phase pauses with external rental DID", async () => {
      const queue = createPortalJobQueue(app.prisma);
      const job = await queue.enqueue({
        companyId: companyIdNum,
        portal: "TARS",
        kind: "CREATE_RENTAL",
        stage: "OPEN",
        dedupeKey: `P7-OPEN:${Date.now()}`,
        contractNumber: "P7-TEST",
        payload: {
          portalBaseUrl: fake.baseUrl,
          contractId: "p7-contract",
          contractNumber: "P7-TEST",
          stage: "OPEN",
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
      assert.equal(await runner.runOnce(), true);
      const row = await app.prisma.tarsPortalJob.findUniqueOrThrow({ where: { id: job.id } });
      assert.equal(row.status, "WAITING_INPUT");
      assert.equal(row.stage, "OPEN");
      assert.ok(row.externalRentalDid);
    });

    test("dry-run stops before OPEN submit with masked evidence", async () => {
      const accounts = (await import("src/modules/integrations/tars-portal/portal-account.service"))
        .createPortalAccountService(app.prisma);
      await accounts.upsertAccount(companyIdNum, "TARS", { enabled: true, dryRun: true });
      await seedFreshPortalEgress(app.prisma, companyIdNum, "TARS");
      const queue = createPortalJobQueue(app.prisma);
      const job = await queue.enqueue({
        companyId: companyIdNum,
        portal: "TARS",
        kind: "CREATE_RENTAL",
        stage: "OPEN",
        dedupeKey: `P7-DRY-OPEN:${Date.now()}`,
        contractNumber: "P7-DRY",
        payload: {
          portalBaseUrl: fake.baseUrl,
          contractId: "p7-dry",
          contractNumber: "P7-DRY",
          stage: "OPEN",
        },
        availableAt: new Date(0),
      });
      const runner = createWorkerRunner({
        transport: createDbWorkerTransport(app),
        workerId: `${workerId}-dry-open`,
        prisma: app.prisma,
        app,
        notify: app.notify,
      });
      assert.equal(await runner.runOnce(), true);
      const row = await app.prisma.tarsPortalJob.findUniqueOrThrow({ where: { id: job.id } });
      assert.equal(row.status, "FAILED");
      assert.equal(row.errorCode, "TARS_DRY_RUN");
      assert.ok(row.evidenceKey);
      assert.equal(row.externalRentalDid, null);
    });

    test("dry-run stops before renter OTP request (no portal mutation)", async () => {
      const accounts = (await import("src/modules/integrations/tars-portal/portal-account.service"))
        .createPortalAccountService(app.prisma);
      await accounts.upsertAccount(companyIdNum, "TARS", { enabled: true, dryRun: true });
      await seedFreshPortalEgress(app.prisma, companyIdNum, "TARS");
      const queue = createPortalJobQueue(app.prisma);
      const job = await queue.enqueue({
        companyId: companyIdNum,
        portal: "TARS",
        kind: "CREATE_RENTAL",
        stage: "ATTACH_RENTER",
        dedupeKey: `P7-DRY-ATTACH:${Date.now()}`,
        contractNumber: "P7-DRY-A",
        externalRentalDid: "did-dry-attach",
        payload: {
          portalBaseUrl: fake.baseUrl,
          contractId: "p7-dry-a",
          contractNumber: "P7-DRY-A",
          stage: "ATTACH_RENTER",
        },
        availableAt: new Date(0),
      });
      const runner = createWorkerRunner({
        transport: createDbWorkerTransport(app),
        workerId: `${workerId}-dry-attach`,
        prisma: app.prisma,
        app,
        notify: app.notify,
      });
      assert.equal(await runner.runOnce(), true);
      const row = await app.prisma.tarsPortalJob.findUniqueOrThrow({ where: { id: job.id } });
      assert.equal(row.status, "FAILED");
      assert.equal(row.errorCode, "TARS_DRY_RUN");
      assert.ok(row.evidenceKey);
    });
  });
}