import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import { companyId as resolveCompanyId } from "tests/helpers/operating-company";
import { createPortalJobQueue } from "src/modules/integrations/tars-portal/portal-job.queue";
import { buildWorkerDbApp } from "src/tars-worker/transport/db.transport";

const RUN = process.env.RUN_INTEGRATION === "true" && Boolean(process.env.TEST_DATABASE_URL);

if (!RUN) {
  test("uncertain portal mutation skipped", { skip: true });
} else {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;
  process.env.TARS_PORTAL_ENABLED = "true";

  describe("uncertain external portal mutations", { concurrency: false }, () => {
    let app: Awaited<ReturnType<typeof buildWorkerDbApp>>;
    let companyIdNum = 0;

    before(async () => {
      app = await buildWorkerDbApp();
      companyIdNum = await resolveCompanyId(app.prisma, "ELITE");
      const accounts = (await import("src/modules/integrations/tars-portal/portal-account.service"))
        .createPortalAccountService(app.prisma);
      await accounts.upsertAccount(companyIdNum, "TARS", { enabled: true });
      await app.prisma.tarsPortalAccount.update({
        where: { companyId_portal: { companyId: companyIdNum, portal: "TARS" } },
        data: { egressConfig: { lastSuccessAt: new Date().toISOString(), lastWorkerId: "fresh" } },
      });
    });

    after(async () => {
      await app.prisma.tarsPortalJob.deleteMany({ where: { companyId: companyIdNum, portal: "TARS" } });
      await app.close();
    });

    test("stale lock after submission intent fails closed and is not requeued", async () => {
      const queue = createPortalJobQueue(app.prisma);
      const dedupe = `UPDATE-LOST:${Date.now()}`;
      const job = await queue.enqueue({
        companyId: companyIdNum,
        portal: "TARS",
        kind: "UPDATE_RENTAL",
        dedupeKey: dedupe,
        payload: {
          submissionIntent: {
            phase: "UPDATE",
            recordedAt: new Date().toISOString(),
            contractNumber: "LOST-1",
          },
        },
      });
      await app.prisma.tarsPortalJob.update({
        where: { id: job.id },
        data: {
          status: "RUNNING",
          lockedBy: "crashed-worker",
          lockedAt: new Date(Date.now() - 10 * 60_000),
          heartbeatAt: new Date(Date.now() - 10 * 60_000),
        },
      });
      const claimed = await queue.claimNext("recovery-worker");
      assert.notEqual(claimed?.id, job.id);
      const row = await app.prisma.tarsPortalJob.findUniqueOrThrow({ where: { id: job.id } });
      assert.equal(row.status, "FAILED");
      assert.equal(row.errorCode, "UNKNOWN_OUTCOME");
      const again = await queue.enqueue({
        companyId: companyIdNum,
        portal: "TARS",
        kind: "UPDATE_RENTAL",
        dedupeKey: dedupe,
        payload: { submissionIntent: { phase: "UPDATE", recordedAt: new Date().toISOString() } },
      });
      assert.equal(again.id, job.id);
      assert.equal(again.status, "FAILED");
      assert.equal(
        await app.prisma.tarsPortalJob.count({ where: { dedupeKey: dedupe } }),
        1,
      );
    });

    test("UNKNOWN_OUTCOME fail does not return the job to QUEUED", async () => {
      const queue = createPortalJobQueue(app.prisma);
      const job = await queue.enqueue({
        companyId: companyIdNum,
        portal: "TARS",
        kind: "CANCEL_RENTAL",
        dedupeKey: `CANCEL-LOST:${Date.now()}`,
        payload: {},
      });
      // Egress gating is worker-scoped: seed a fresh success for the claiming worker.
      await app.prisma.tarsPortalAccount.update({
        where: { companyId_portal: { companyId: companyIdNum, portal: "TARS" } },
        data: { egressConfig: { lastSuccessAt: new Date().toISOString(), lastWorkerId: "cancel-worker", lastErrorCode: null } },
      });
      const claimed = await queue.claimNext("cancel-worker");
      assert.equal(claimed?.id, job.id);
      await queue.fail(job.id, "cancel-worker", claimed!.attempt, {
        errorCode: "UNKNOWN_OUTCOME",
        retry: false,
      });
      const row = await app.prisma.tarsPortalJob.findUniqueOrThrow({ where: { id: job.id } });
      assert.equal(row.status, "FAILED");
      assert.equal(row.errorCode, "UNKNOWN_OUTCOME");
      const next = await queue.claimNext("cancel-worker-2");
      assert.notEqual(next?.id, job.id);
    });
  });
}
