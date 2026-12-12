import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import type { PrismaClient } from "@prisma/client";
import { companyId as resolveCompanyId } from "tests/helpers/operating-company";

const RUN =
  process.env.RUN_INTEGRATION === "true" && Boolean(process.env.TEST_DATABASE_URL);

if (!RUN) {
  test("tars portal queue skipped (RUN_INTEGRATION + TEST_DATABASE_URL)", { skip: true });
} else {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;
  process.env.TARS_SECRET_KEY = process.env.TARS_SECRET_KEY?.trim() || "integration-test-tars-secret-key-32c";

  describe("tars portal queue integration", { concurrency: false }, () => {
    let prisma: PrismaClient;
    let uniqueCompanyId = 0;
    let eliteCompanyId = 0;

    before(async () => {
      const { buildApp } = await import("src/app");
      const app = await buildApp({ disableScheduler: true });
      prisma = app.prisma;
      uniqueCompanyId = await resolveCompanyId(prisma, "UNIQUE");
      eliteCompanyId = await resolveCompanyId(prisma, "ELITE");
      const accounts = (await import("src/modules/integrations/tars-portal/portal-account.service"))
        .createPortalAccountService(prisma);
      await accounts.upsertAccount(uniqueCompanyId, "TARS", { enabled: true });
      await accounts.upsertAccount(eliteCompanyId, "TARS", { enabled: true });
      const { seedFreshPortalEgress } = await import("tests/helpers/portal-egress-seed");
      await seedFreshPortalEgress(prisma, uniqueCompanyId, "TARS");
      await seedFreshPortalEgress(prisma, eliteCompanyId, "TARS");
      await prisma.tarsPortalJob.deleteMany({
        where: { companyId: { in: [uniqueCompanyId, eliteCompanyId] }, portal: "TARS" },
      });
      await prisma.tarsPortalAccount.updateMany({
        where: { companyId: { in: [uniqueCompanyId, eliteCompanyId] }, portal: "TARS" },
        data: { leaseOwner: null, leaseExpiresAt: null },
      });
    });

    after(async () => {
      await prisma.$disconnect();
    });

    test("dedupe, distinct claimers, company lease, stale recovery, DTO safety, credentials crypto", async () => {
      const { createPortalAccountService } = await import(
        "src/modules/integrations/tars-portal/portal-account.service"
      );
      const { createPortalJobQueue } = await import(
        "src/modules/integrations/tars-portal/portal-job.queue"
      );
      const { releasePortalAccountLease } = await import(
        "src/modules/integrations/tars-portal/portal-account.lease"
      );
      const { seedFreshPortalEgress } = await import("tests/helpers/portal-egress-seed");
      const accounts = createPortalAccountService(prisma);
      const queue = createPortalJobQueue(prisma);
      const run = Date.now().toString(36);

      await accounts.setCredentials(uniqueCompanyId, "TARS", {
        username: `u-${run}`,
        password: "secret-pass-123",
      });
      const dto = await accounts.getAccount(uniqueCompanyId, "TARS");
      assert.ok(dto);
      const serialized = JSON.stringify(dto);
      assert.doesNotMatch(serialized, /secret-pass-123/);
      assert.equal(serialized.includes("secretEncrypted"), false);

      const cipher = (
        await prisma.tarsPortalAccount.findUniqueOrThrow({
          where: { companyId_portal: { companyId: uniqueCompanyId, portal: "TARS" } },
        })
      ).secretEncrypted!;
      const { decryptWithKey } = await import("src/lib/security/encryption");
      assert.throws(() => decryptWithKey("other-test-tars-secret-key-abcdefghij", cipher));

      const dedupeKey = `TEST:${run}:1`;
      const first = await queue.enqueue({
        companyId: uniqueCompanyId,
        portal: "TARS",
        kind: "EGRESS_CHECK",
        dedupeKey,
        payload: { v: 1 },
      });
      const second = await queue.enqueue({
        companyId: uniqueCompanyId,
        portal: "TARS",
        kind: "EGRESS_CHECK",
        dedupeKey,
        payload: { v: 2 },
      });
      assert.equal(second.id, first.id);

      await queue.enqueue({
        companyId: uniqueCompanyId,
        portal: "TARS",
        kind: "LOGIN",
        dedupeKey: `U2:${run}`,
        payload: {},
      });
      await queue.enqueue({
        companyId: eliteCompanyId,
        portal: "TARS",
        kind: "LOGIN",
        dedupeKey: `E2:${run}`,
        payload: {},
      });

      const w1 = `worker-a-${run}`;
      const w2 = `worker-b-${run}`;
      // Egress gating is worker-scoped: seed a fresh success for each claiming worker.
      await seedFreshPortalEgress(prisma, uniqueCompanyId, "TARS", w1);
      await seedFreshPortalEgress(prisma, eliteCompanyId, "TARS", w1);
      const j1 = await queue.claimNext(w1);
      await seedFreshPortalEgress(prisma, uniqueCompanyId, "TARS", w2);
      await seedFreshPortalEgress(prisma, eliteCompanyId, "TARS", w2);
      const j2 = await queue.claimNext(w2);
      assert.ok(j1 && j2);
      assert.notEqual(j1.id, j2.id);

      await queue.enqueue({
        companyId: uniqueCompanyId,
        portal: "TARS",
        kind: "PULL_FINES",
        dedupeKey: `SERIAL:${run}`,
        payload: {},
      });
      const blocked = await queue.claimNext(`worker-c-${run}`);
      assert.equal(blocked, null);
      await queue.complete(j1.id, w1, j1.attempt, { ok: true });
      await releasePortalAccountLease(prisma, {
        companyId: j1.companyId,
        portal: j1.portal,
        ownerToken: w1,
      });
      await seedFreshPortalEgress(prisma, uniqueCompanyId, "TARS", `worker-d-${run}`);
      const afterComplete = await queue.claimNext(`worker-d-${run}`);
      assert.ok(afterComplete);
      assert.equal(afterComplete.companyId, uniqueCompanyId);

      const staleJob = await queue.enqueue({
        companyId: eliteCompanyId,
        portal: "TARS",
        kind: "EGRESS_CHECK",
        dedupeKey: `STALE:${run}`,
        payload: {},
      });
      await prisma.tarsPortalJob.update({
        where: { id: staleJob.id },
        data: {
          status: "RUNNING",
          lockedBy: `stale-${run}`,
          lockedAt: new Date(Date.now() - 10 * 60_000),
          heartbeatAt: new Date(Date.now() - 10 * 60_000),
        },
      });
      await queue.claimNext(`stale-fix-${run}`);
      const revived = await prisma.tarsPortalJob.findUniqueOrThrow({ where: { id: staleJob.id } });
      assert.equal(revived.status, "QUEUED");
    });

    test("egress gating is worker-scoped and a failed probe invalidates success immediately", async () => {
      const { createPortalJobQueue } = await import(
        "src/modules/integrations/tars-portal/portal-job.queue"
      );
      const { recordPortalEgressResult } = await import(
        "src/modules/integrations/tars-portal/portal-egress.state"
      );
      const { releasePortalAccountLease } = await import(
        "src/modules/integrations/tars-portal/portal-account.lease"
      );
      const { seedFreshPortalEgress } = await import("tests/helpers/portal-egress-seed");
      const queue = createPortalJobQueue(prisma);
      const run = Date.now().toString(36);
      const probingWorker = `egress-prober-${run}`;

      await prisma.tarsPortalJob.deleteMany({
        where: { companyId: { in: [uniqueCompanyId, eliteCompanyId] }, portal: "TARS" },
      });
      await prisma.tarsPortalAccount.updateMany({
        where: { companyId: { in: [uniqueCompanyId, eliteCompanyId] }, portal: "TARS" },
        data: { leaseOwner: null, leaseExpiresAt: null },
      });
      await seedFreshPortalEgress(prisma, uniqueCompanyId, "TARS", probingWorker);
      await queue.enqueue({
        companyId: uniqueCompanyId,
        portal: "TARS",
        kind: "LOGIN",
        dedupeKey: `WSCOPE:${run}:1`,
        payload: {},
      });

      // A different worker may not claim non-probe jobs on the prober's success.
      assert.equal(await queue.claimNext(`egress-stranger-${run}`), null);

      // The probing worker claims on its own success.
      const claimed = await queue.claimNext(probingWorker);
      assert.ok(claimed);
      await queue.complete(claimed.id, probingWorker, claimed.attempt, { ok: true });
      await releasePortalAccountLease(prisma, {
        companyId: claimed.companyId,
        portal: claimed.portal,
        ownerToken: probingWorker,
      });

      // A later failed probe invalidates the prior success immediately.
      await recordPortalEgressResult(prisma, {
        companyId: uniqueCompanyId,
        portal: "TARS",
        workerId: probingWorker,
        ok: false,
        errorCode: "EGRESS_BLOCKED",
      });
      await queue.enqueue({
        companyId: uniqueCompanyId,
        portal: "TARS",
        kind: "LOGIN",
        dedupeKey: `WSCOPE:${run}:2`,
        payload: {},
      });
      assert.equal(await queue.claimNext(probingWorker), null);

      const account = await prisma.tarsPortalAccount.findUniqueOrThrow({
        where: { companyId_portal: { companyId: uniqueCompanyId, portal: "TARS" } },
      });
      const cfg = account.egressConfig as { lastSuccessAt?: string | null; lastErrorCode?: string | null };
      assert.equal(cfg.lastSuccessAt, null);
      assert.equal(cfg.lastErrorCode, "EGRESS_BLOCKED");
    });
  });
}