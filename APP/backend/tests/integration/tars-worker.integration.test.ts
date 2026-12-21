import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { mkdtempSync } from "node:fs";
import { readFileSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { generateOpaqueToken, hashToken } from "src/lib/security/tokens";
import { companyId as resolveCompanyId } from "tests/helpers/operating-company";
import { startFakeTarsPortal } from "tests/fixtures/fake-tars-portal/server";
import { createPortalJobQueue } from "src/modules/integrations/tars-portal/portal-job.queue";
import { buildWorkerDbApp, createDbWorkerTransport } from "src/tars-worker/transport/db.transport";
import { createInjectHttpWorkerTransport } from "tests/helpers/worker-http-inject.transport";
import { createWorkerRunner } from "src/tars-worker/runner";
import { createWorkerId } from "src/tars-worker/worker-id";
import { shutdownBrowserContexts } from "src/tars-worker/browser/context-manager";
import { seedFreshPortalEgress } from "tests/helpers/portal-egress-seed";

const RUN =
  process.env.RUN_INTEGRATION === "true" && Boolean(process.env.TEST_DATABASE_URL);

if (!RUN) {
  test("tars worker skipped (RUN_INTEGRATION + TEST_DATABASE_URL)", { skip: true });
} else {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;
  process.env.SCHEDULER_ENABLED = "false";
  process.env.TARS_LEGACY_FIXTURES = "true";
  process.env.TARS_EGRESS_EXPECT_COUNTRY = "AE";
  process.env.TARS_SECRET_KEY =
    process.env.TARS_SECRET_KEY?.trim() || "integration-test-tars-secret-key-32c";
  process.env.FILE_STORAGE_DIR = mkdtempSync(path.join(os.tmpdir(), "tars-worker-evidence-"));

  describe("tars worker", { concurrency: false }, () => {
    let app: FastifyInstance;
    let fake: Awaited<ReturnType<typeof startFakeTarsPortal>>;
    let companyIdNum = 0;
    let workerKey = "";
    const workerId = createWorkerId();

    before(async () => {
      fake = await startFakeTarsPortal();
      app = await buildWorkerDbApp();
      companyIdNum = await resolveCompanyId(app.prisma, "ELITE");
      const accounts = (await import("src/modules/integrations/tars-portal/portal-account.service"))
        .createPortalAccountService(app.prisma);
      await accounts.upsertAccount(companyIdNum, "TARS", { enabled: true });
      await seedFreshPortalEgress(app.prisma, companyIdNum, "TARS");
      await resetCompanyPortalJobs(app, companyIdNum);

      const prefix = `cxk_${randomBytes(4).toString("hex")}`;
      const secret = generateOpaqueToken(24);
      workerKey = `${prefix}.${secret}`;
      await app.prisma.apiKey.create({
        data: {
          name: `tars-worker-${prefix}`,
          prefix,
          secretHash: hashToken(workerKey),
          scopes: ["tars.worker"],
          allBranches: true,
        },
      });
    });

    after(async () => {
      await shutdownBrowserContexts();
      await fake.close();
      await app.close();
    });

    test("db transport: EGRESS_CHECK against fake portal succeeds", async () => {
      await resetCompanyPortalJobs(app, companyIdNum);
      const queue = createPortalJobQueue(app.prisma);
      const job = await queue.enqueue({
        companyId: companyIdNum,
        portal: "TARS",
        kind: "EGRESS_CHECK",
        dedupeKey: `EGRESS:${Date.now()}`,
        payload: { portalBaseUrl: fake.baseUrl },
      });
      const transport = createDbWorkerTransport(app);
      const runner = createWorkerRunner({ transport, workerId: `${workerId}-egress` });
      const ran = await runner.runOnce();
      assert.equal(ran, true);
      const row = await app.prisma.tarsPortalJob.findUniqueOrThrow({ where: { id: job.id } });
      assert.equal(row.status, "SUCCEEDED");
      assert.ok(row.evidenceKey);
      const evidenceHtml = readFileSync(
        path.join(process.env.FILE_STORAGE_DIR!, "tars-evidence", row.evidenceKey!, "page.html"),
        "utf8",
      );
      assert.match(evidenceHtml, /value="\*\*\*"/);
    });

    test("egress blocks on geo-block mode", async () => {
      await resetCompanyPortalJobs(app, companyIdNum);
      fake.setMode("geo-block");
      const queue = createPortalJobQueue(app.prisma);
      const job = await queue.enqueue({
        companyId: companyIdNum,
        portal: "TARS",
        kind: "EGRESS_CHECK",
        dedupeKey: `EGRESS-BLOCK:${Date.now()}`,
        payload: { portalBaseUrl: fake.baseUrl },
      });
      const transport = createDbWorkerTransport(app);
      const runner = createWorkerRunner({ transport, workerId: `${workerId}-block` });
      const ran = await runner.runOnce();
      assert.equal(ran, true);
      const row = await app.prisma.tarsPortalJob.findUniqueOrThrow({ where: { id: job.id } });
      assert.equal(row.status, "FAILED");
      assert.equal(row.errorCode, "EGRESS_BLOCKED");
      fake.setMode("normal");
    });

    test("http API transport runs EGRESS_CHECK (runner without worker DB)", async () => {
      await resetCompanyPortalJobs(app, companyIdNum);
      const queue = createPortalJobQueue(app.prisma);
      const job = await queue.enqueue({
        companyId: companyIdNum,
        portal: "TARS",
        kind: "EGRESS_CHECK",
        dedupeKey: `EGRESS-HTTP:${Date.now()}`,
        payload: { portalBaseUrl: fake.baseUrl },
      });
      const runner = createWorkerRunner({
        transport: createInjectHttpWorkerTransport(app, workerKey),
        workerId: `${workerId}-http-egress`,
      });
      assert.equal(await runner.runOnce(), true);
      const row = await app.prisma.tarsPortalJob.findUniqueOrThrow({ where: { id: job.id } });
      assert.equal(row.status, "SUCCEEDED");
      assert.ok(row.evidenceKey);
      const evidenceHtml = readFileSync(
        path.join(process.env.FILE_STORAGE_DIR!, "tars-evidence", row.evidenceKey!, "page.html"),
        "utf8",
      );
      assert.match(evidenceHtml, /value="\*\*\*"/);
    });

    test("http worker routes via inject (claim idempotent)", async () => {
      await resetCompanyPortalJobs(app, companyIdNum);
      const accounts = (await import("src/modules/integrations/tars-portal/portal-account.service"))
        .createPortalAccountService(app.prisma);
      const credPassword = `worker-cred-${Date.now()}`;
      await accounts.setCredentials(companyIdNum, "TARS", {
        username: `worker-u-${Date.now()}`,
        password: credPassword,
      });
      const queue = createPortalJobQueue(app.prisma);
      await queue.enqueue({
        companyId: companyIdNum,
        portal: "TARS",
        kind: "LOGIN",
        dedupeKey: `LOGIN:${Date.now()}`,
        payload: {},
      });
      // Egress gating is worker-scoped: seed a fresh success for this worker.
      await seedFreshPortalEgress(app.prisma, companyIdNum, "TARS", `${workerId}-http`);

      const claim = await app.inject({
        method: "POST",
        url: "/api/v1/tars-worker/claim",
        headers: {
          authorization: `Bearer ${workerKey}`,
          "idempotency-key": `claim-test-${Date.now()}`,
          "content-type": "application/json",
        },
        payload: { workerId: `${workerId}-http` },
      });
      assert.equal(claim.statusCode, 200, claim.body);
      const claimBody = JSON.parse(claim.body) as { data: { job: { id: string; attempt: number } | null } };
      assert.ok(claimBody.data.job);
      const httpWorker = `${workerId}-http`;

      const denied = await app.inject({
        method: "GET",
        url: `/api/v1/tars-worker/account-secrets?companyId=${companyIdNum}&portal=TARS&workerId=not-the-claimer`,
        headers: { authorization: `Bearer ${workerKey}` },
      });
      assert.equal(denied.statusCode, 403, denied.body);

      const secrets = await app.inject({
        method: "GET",
        url: `/api/v1/tars-worker/account-secrets?companyId=${companyIdNum}&portal=TARS&workerId=${httpWorker}`,
        headers: { authorization: `Bearer ${workerKey}` },
      });
      assert.equal(secrets.statusCode, 200, secrets.body);
      const secretsBody = JSON.parse(secrets.body) as { data: { password: string } };
      assert.equal(secretsBody.data.password, credPassword);
      assert.doesNotMatch(secrets.body, /secret-pass-123/);

      const staleComplete = await app.inject({
        method: "POST",
        url: "/api/v1/tars-worker/complete",
        headers: {
          authorization: `Bearer ${workerKey}`,
          "idempotency-key": `stale-${Date.now()}`,
          "content-type": "application/json",
        },
        payload: {
          jobId: claimBody.data.job!.id,
          workerId: httpWorker,
          attempt: claimBody.data.job!.attempt + 99,
          result: { forged: true },
        },
      });
      assert.equal(staleComplete.statusCode, 200, staleComplete.body);
      const staleBody = JSON.parse(staleComplete.body) as { data: { ok: boolean } };
      assert.equal(staleBody.data.ok, false);

      const release = await app.inject({
        method: "POST",
        url: "/api/v1/tars-worker/fail",
        headers: {
          authorization: `Bearer ${workerKey}`,
          "idempotency-key": `release-${Date.now()}`,
          "content-type": "application/json",
        },
        payload: {
          jobId: claimBody.data.job!.id,
          workerId: httpWorker,
          attempt: claimBody.data.job!.attempt,
          errorCode: "SELECTOR_NOT_CONFIGURED",
          retry: false,
        },
      });
      assert.equal(release.statusCode, 200, release.body);
      await resetCompanyPortalJobs(app, companyIdNum);
    });

    test("remote worker HTTP can run lifecycle and fines cycles", async () => {
      process.env.TARS_PORTAL_ENABLED = "true";
      process.env.TARS_PORTAL_FINES_ENABLED = "true";
      const headers = {
        authorization: `Bearer ${workerKey}`,
        "idempotency-key": `cycle-${Date.now()}`,
        "content-type": "application/json",
      };
      const lifecycle = await app.inject({
        method: "POST",
        url: "/api/v1/tars-worker/lifecycle-cycle",
        headers,
        payload: {},
      });
      assert.equal(lifecycle.statusCode, 200, lifecycle.body);
      const fines = await app.inject({
        method: "POST",
        url: "/api/v1/tars-worker/fines-cycle",
        headers: { ...headers, "idempotency-key": `fines-${Date.now()}` },
        payload: {},
      });
      assert.equal(fines.statusCode, 200, fines.body);
      await resetCompanyPortalJobs(app, companyIdNum);
      delete process.env.TARS_PORTAL_ENABLED;
      delete process.env.TARS_PORTAL_FINES_ENABLED;
    });

    test("http egress schedule, stale block, recovery and worker identity", async () => {
      process.env.TARS_PORTAL_ENABLED = "true";
      process.env.TARS_ELITE_BASE_URL = fake.baseUrl;
      await resetCompanyPortalJobs(app, companyIdNum);
      const scheduled = await app.inject({
        method: "POST",
        url: "/api/v1/tars-worker/egress-schedule",
        headers: {
          authorization: `Bearer ${workerKey}`,
          "idempotency-key": `egress-schedule-${Date.now()}`,
          "content-type": "application/json",
        },
        payload: {},
      });
      assert.equal(scheduled.statusCode, 200, scheduled.body);
      const body = JSON.parse(scheduled.body) as { data: { enqueued: number } };
      assert.ok(body.data.enqueued >= 1);

      const queue = createPortalJobQueue(app.prisma);
      await app.prisma.tarsPortalAccount.update({
        where: { companyId_portal: { companyId: companyIdNum, portal: "TARS" } },
        data: { egressConfig: { lastErrorCode: "EGRESS_BLOCKED", lastSuccessAt: null } },
      });
      await app.prisma.tarsPortalJob.updateMany({
        where: { companyId: companyIdNum, kind: "EGRESS_CHECK", status: "QUEUED" },
        data: { status: "FAILED", errorCode: "EGRESS_BLOCKED" },
      });
      const login = await queue.enqueue({
        companyId: companyIdNum,
        portal: "TARS",
        kind: "LOGIN",
        dedupeKey: `LOGIN-BLOCK:${Date.now()}`,
        payload: {},
      });
      const blocked = await queue.claimNext(`${workerId}-no-egress`);
      assert.equal(blocked, null);
      const stillQueued = await app.prisma.tarsPortalJob.findUniqueOrThrow({ where: { id: login.id } });
      assert.equal(stillQueued.status, "QUEUED");

      await app.prisma.tarsPortalJob.updateMany({
        where: { companyId: companyIdNum, kind: "EGRESS_CHECK", errorCode: "EGRESS_BLOCKED" },
        data: { status: "QUEUED", errorCode: null, availableAt: new Date() },
      });
      const egress = await app.prisma.tarsPortalJob.findFirst({
        where: { companyId: companyIdNum, kind: "EGRESS_CHECK", status: "QUEUED" },
      });
      assert.ok(egress);
      const runner = createWorkerRunner({
        transport: createInjectHttpWorkerTransport(app, workerKey),
        workerId: `${workerId}-egress-id`,
      });
      assert.equal(await runner.runOnce(), true);
      const account = await app.prisma.tarsPortalAccount.findUniqueOrThrow({
        where: { companyId_portal: { companyId: companyIdNum, portal: "TARS" } },
      });
      const cfg = account.egressConfig as { lastWorkerId?: string; lastSuccessAt?: string };
      assert.equal(cfg.lastWorkerId, `${workerId}-egress-id`);
      assert.ok(cfg.lastSuccessAt);

      await app.prisma.tarsPortalAccount.update({
        where: { companyId_portal: { companyId: companyIdNum, portal: "TARS" } },
        data: {
          egressConfig: {
            lastSuccessAt: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
            lastWorkerId: "other-worker",
          },
        },
      });
      const staleClaim = await queue.claimNext(`${workerId}-stale`);
      assert.equal(staleClaim?.kind ?? null, staleClaim?.kind === "EGRESS_CHECK" ? "EGRESS_CHECK" : null);

      await app.prisma.tarsPortalAccount.update({
        where: { companyId_portal: { companyId: companyIdNum, portal: "TARS" } },
        data: {
          egressConfig: {
            lastSuccessAt: new Date().toISOString(),
            lastWorkerId: `${workerId}-egress-id`,
          },
        },
      });
      // Worker-scoped gating: another worker may not claim non-probe jobs on
      // the probing worker's success; the probing worker itself can.
      const crossWorker = await queue.claimNext(`${workerId}-recovered`);
      assert.equal(crossWorker, null);
      const recovered = await queue.claimNext(`${workerId}-egress-id`);
      assert.equal(recovered?.id, login.id);
      await resetCompanyPortalJobs(app, companyIdNum);
    });
  });
}

async function resetCompanyPortalJobs(app: FastifyInstance, companyId: number): Promise<void> {
  await app.prisma.tarsPortalJob.deleteMany({
    where: { companyId, portal: "TARS" },
  });
  await app.prisma.tarsPortalAccount.updateMany({
    where: { companyId, portal: "TARS" },
    data: { leaseOwner: null, leaseExpiresAt: null },
  });
}