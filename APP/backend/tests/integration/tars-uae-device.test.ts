import { fixtureDocuments } from "tests/fixtures/uae-documents";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { hashToken } from "src/lib/security/tokens";
import { companyId } from "tests/helpers/operating-company";
import { buildWorkerDbApp } from "src/tars-worker/transport/db.transport";

test(
  "device health, binding, mode restrictions and revocation",
  { skip: process.env.RUN_INTEGRATION !== "true" || !process.env.TEST_DATABASE_URL },
  async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;
    delete process.env.TARS_LEGACY_FIXTURES;
    const device = randomUUID(),
      workerId = device + "." + randomUUID();
    const prefix = "cxk_" + randomBytes(4).toString("hex");
    const key = prefix + "." + randomBytes(24).toString("hex");
    const app = await buildWorkerDbApp();
    try {
      const company = await companyId(app.prisma, "ELITE");
      process.env.TARS_UAE_DEVICES = JSON.stringify([{ device, prefix, company, mode: "DISCOVERY" }]);
      const api = await app.prisma.apiKey.create({
        data: {
          name: "synthetic-" + prefix,
          prefix,
          secretHash: hashToken(key),
          scopes: ["tars.worker"],
          allBranches: true,
        },
      });
      const body = {
        workerId,
        mode: "DISCOVERY",
        version: "1.0.0-rc.1",
        browser: "OK",
        ok: 0,
        failed: 0,
        uncertain: 0,
      };
      const post = (path: string, payload: object = body, id = workerId) =>
        app.inject({
          method: "POST",
          url: "/api/v1/tars-worker/" + path,
          headers: {
            authorization: "Bearer " + key,
            "x-diamond-instance": id,
            "idempotency-key": randomUUID(),
          },
          payload,
        });
      const health = await post("device-health");
      assert.equal(health.statusCode, 200, health.body);
      assert.equal(health.json().data.poll, false);
      assert.equal(
        (await post("device-health", body, randomUUID() + "." + randomUUID())).statusCode,
        403,
      );
      assert.equal((await post("claim", { workerId })).statusCode, 403);
      assert.equal((await post("lifecycle-cycle", {})).statusCode, 403);
      assert.equal((await post("fines-cycle", {})).statusCode, 403);
      process.env.TARS_UAE_SYNTHETIC = "true";
      process.env.TARS_UAE_DEVICES = JSON.stringify([{ device, prefix, company, mode: "DEMO" }]);
      process.env.TARS_PORTAL_ENABLED = "false";
      assert.equal((await post("claim", { workerId })).statusCode, 403);
      process.env.TARS_PORTAL_ENABLED = "true";
      const { createPortalAccountService } =
        await import("src/modules/integrations/tars-portal/portal-account.service");
      const { createPortalJobQueue } =
        await import("src/modules/integrations/tars-portal/portal-job.queue");
      const accounts = createPortalAccountService(app.prisma);
      const queue = createPortalJobQueue(app.prisma);
      const other = await companyId(app.prisma, "UNIQUE");
      for (const id of [other, company]) {
        await accounts.upsertAccount(id, "TARS", { enabled: true, dryRun: true });
        await queue.enqueue({
          companyId: id,
          portal: "TARS",
          kind: "EGRESS_CHECK",
          dedupeKey: "uae-demo:" + randomUUID(),
          payload: {},
        });
      }
      const claim = await post("claim", { workerId });
      assert.equal(claim.statusCode, 200);
      const job = claim.json().data.job;
      assert.equal(job.companyId, company);
      const payload = { workerId, jobId: job.id };
      assert.equal((await post("jobs/document", { ...payload, slot: "passport" })).statusCode, 403);
      assert.equal(
        (await post("jobs/document", { ...payload, jobId: randomUUID(), slot: "contract" })).statusCode,
        403,
      );
      assert.equal((await post("heartbeat", payload)).json().data.ok, true);
      assert.equal((await post("submission-intent", { ...payload, phase: "CREATE" })).statusCode, 403);
      const complete = { ...payload, attempt: job.attempt, result: { ok: true, countryCode: "AE" } };
      assert.equal((await post("complete", { ...complete, attempt: job.attempt + 1 })).statusCode, 403);
      const staleInstance = device + "." + randomUUID();
      assert.equal(
        (await post("heartbeat", { ...payload, workerId: staleInstance }, staleInstance)).statusCode,
        403,
      );
      assert.equal((await post("complete", complete)).json().data.ok, true);
      assert.equal((await post("complete", complete)).statusCode, 403);
      assert.equal((await post("claim", { workerId })).json().data.job, null);
      const contractId = randomUUID(),
        contractNumber = "SYNTHETIC";
      const docs = await queue.enqueue({
        companyId: company,
        portal: "TARS",
        kind: "CREATE_RENTAL",
        dedupeKey: "uae-demo:" + randomUUID(),
        contractId,
        contractNumber,
        payload: { contract: { contractId, contractNumber }, company: { companyId: company } },
      });
      assert.equal((await post("claim", { workerId })).json().data.job.id, docs.id);
      const req = { workerId, jobId: docs.id, slot: "contract" };
      await fixtureDocuments(app, other, contractId);
      assert.equal((await post("jobs/document", req)).statusCode, 403);
      await fixtureDocuments(app, company, contractId);
      assert.equal(
        (await post("jobs/document", { ...req, workerId: staleInstance }, staleInstance)).statusCode,
        403,
      );
      const ok = await post("jobs/document", req);
      assert.equal(ok.statusCode, 200);
      assert.equal(ok.json().data.contractId, contractId);
      assert.match(String(ok.headers["cache-control"]), /no-store/);
      assert.equal((await post("jobs/document", { ...req, slot: "identity" })).statusCode, 403);
      assert.equal(
        (
          await post("fail", {
            workerId,
            jobId: docs.id,
            attempt: docs.attempt,
            errorCode: "AUTH_INTERRUPTED",
            retry: false,
          })
        ).statusCode,
        200,
      );
      assert.equal((await post("jobs/document", req)).statusCode, 403);
      const change = await queue.enqueue({
        companyId: company,
        portal: "TARS",
        kind: "UPDATE_RENTAL",
        dedupeKey: "uae-demo:" + randomUUID(),
        payload: {},
      });
      const owned = (await post("claim", { workerId })).json().data.job;
      assert.equal(owned?.id, change.id);
      const mutation = { workerId, jobId: change.id };
      assert.equal(
        (await post("complete", { ...mutation, attempt: owned.attempt, result: {} })).statusCode,
        403,
      );
      assert.equal((await post("submission-intent", { ...mutation, phase: "CREATE" })).statusCode, 403);
      process.env.TARS_PORTAL_ENABLED = "false";
      assert.equal((await post("submission-intent", { ...mutation, phase: "UPDATE" })).statusCode, 403);
      process.env.TARS_PORTAL_ENABLED = "true";
      assert.equal((await post("heartbeat", mutation)).json().data.ok, true);
      await app.prisma.tarsPortalAccount.updateMany({
        where: { companyId: company, portal: "TARS", leaseOwner: workerId },
        data: { leaseExpiresAt: new Date(0) },
      });
      assert.equal((await post("heartbeat", mutation)).statusCode, 403);
      assert.equal((await post("submission-intent", { ...mutation, phase: "UPDATE" })).statusCode, 403);
      const unchanged = await app.prisma.tarsPortalJob.findUniqueOrThrow({ where: { id: change.id } });
      assert.equal(unchanged.status, "RUNNING");
      assert.equal((unchanged.payload as Record<string, unknown>).submissionIntent, undefined);
      await app.prisma.apiKey.update({ where: { id: api.id }, data: { revokedAt: new Date() } });
      assert.ok(
        [401, 403].includes((await post("device-health", { ...body, mode: "DEMO" })).statusCode),
      );
    } finally {
      await app.close();
    }
  },
);
