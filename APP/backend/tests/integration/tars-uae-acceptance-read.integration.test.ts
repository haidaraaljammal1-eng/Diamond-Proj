import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { hashToken } from "src/lib/security/tokens";
import { companyId } from "tests/helpers/operating-company";
import { buildWorkerDbApp } from "src/tars-worker/transport/db.transport";
import { createUaeAcceptanceGrantService } from "src/modules/integrations/tars/uae-acceptance-grant.service";
import { createPortalJobQueue } from "src/modules/integrations/tars-portal/portal-job.queue";
import { createWorkerRunner } from "src/tars-worker/runner";
import { createDbWorkerTransport } from "src/tars-worker/transport/db.transport";
import { startFakeTarsPortal } from "tests/fixtures/fake-tars-portal/server";
import { shutdownBrowserContexts } from "src/tars-worker/browser/context-manager";
import {
  currentChallenge,
  storeStaffLoginOtp,
} from "src/modules/integrations/tars-portal/portal-login-otp";

const RUN = process.env.RUN_INTEGRATION === "true" && Boolean(process.env.TEST_DATABASE_URL);
const ORIGIN = "https://tars.rta.ae";

test(
  "READ_ONLY_ACCEPTANCE isolated chain",
  { skip: !RUN },
  async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;
    process.env.TARS_ELITE_BASE_URL = ORIGIN;
    process.env.TARS_ACCEPTANCE_HARNESS = "true";
    process.env.TARS_PORTAL_ENABLED = "true";
    delete process.env.TARS_LEGACY_FIXTURES;
    const device = randomUUID();
    const workerId = device + "." + randomUUID();
    const prefix = "axk_" + randomBytes(4).toString("hex");
    const key = prefix + "." + randomBytes(24).toString("hex");
    const app = await buildWorkerDbApp();
    let fake: Awaited<ReturnType<typeof startFakeTarsPortal>> | null = null;
    try {
      const company = await companyId(app.prisma, "ELITE");
      const other = await companyId(app.prisma, "UNIQUE");
      await app.prisma.apiKey.create({
        data: {
          name: "acceptance-" + prefix,
          prefix,
          secretHash: hashToken(key),
          scopes: ["tars.worker"],
          allBranches: true,
        },
      });
      process.env.TARS_UAE_DEVICES = JSON.stringify([
        { device, prefix, company, mode: "LIVE_READ_ONLY" },
      ]);
      process.env.TARS_PORTAL_SELECTORS_FILE = path.join(
        __dirname,
        "../fixtures/fake-tars-portal/selectors.json",
      );
      const { createPortalAccountService } =
        await import("src/modules/integrations/tars-portal/portal-account.service");
      const accounts = createPortalAccountService(app.prisma);
      await accounts.upsertAccount(company, "TARS", { enabled: true, dryRun: false });
      await accounts.upsertAccount(other, "TARS", { enabled: true, dryRun: true });
      const { seedFreshPortalEgress } = await import("tests/helpers/portal-egress-seed");
      await seedFreshPortalEgress(app.prisma, company, "TARS", workerId);
      await accounts.setCredentials(company, "TARS", {
        username: "portal-user",
        password: "portal-pass",
      });
      const acceptance = createUaeAcceptanceGrantService(app.prisma);
      const queue = createPortalJobQueue(app.prisma);
      const grant = await acceptance.issueReadOnlyGrant({
        companyId: company,
        deviceId: device,
        origin: ORIGIN,
        profileHash: "audit-pending",
        operations: ["LOGIN", "LOOKUP_AGREEMENT"],
        expiresAt: new Date(Date.now() + 3600000),
      });
      const healthBody = {
        workerId,
        mode: "LIVE_READ_ONLY",
        version: "1.0.0-rc.6.1.2",
        browser: "OK",
        ok: 0,
        failed: 0,
        uncertain: 0,
      };
      const post = (path: string, payload: object = healthBody, id = workerId) =>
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
      assert.equal((await post("device-health")).json().data.poll, true);
      await queue.enqueue({
        companyId: other,
        portal: "TARS",
        kind: "LOGIN",
        dedupeKey: "uae-demo:" + randomUUID(),
        payload: {},
      });
      await queue.enqueue({
        companyId: company,
        portal: "TARS",
        kind: "CREATE_RENTAL",
        dedupeKey: "uae-demo:" + randomUUID(),
        payload: {},
      });
      const lookupJob = await acceptance.enqueueAuthorizedReadJob({
        grantId: grant.id,
        companyId: company,
        deviceId: device,
        kind: "LOOKUP_AGREEMENT",
        agreement: "00123",
        harnessMatches: [
          {
            company,
            agreement: "00123",
            did: "portal-did",
            receipt: "ref-1",
            active: true,
          },
        ],
      });
      const claim = await post("claim", { workerId });
      assert.equal(claim.statusCode, 200);
      assert.equal(claim.json().data.job.id, lookupJob.id);
      const leased = await app.prisma.tarsPortalAccount.findUniqueOrThrow({
        where: { companyId_portal: { companyId: company, portal: "TARS" } },
        select: { leaseOwner: true },
      });
      assert.equal(leased.leaseOwner, workerId);
      const blockedMutation = await app.prisma.tarsPortalJob.findFirstOrThrow({
        where: { companyId: company, kind: "CREATE_RENTAL" },
      });
      assert.equal(blockedMutation.status, "QUEUED");
      const transport = createDbWorkerTransport(app);
      const runner = createWorkerRunner({
        transport,
        workerId,
        boundDeviceId: device,
        prisma: app.prisma,
        app,
      });
      await runner.processJob(claim.json().data.job);
      const finished = await app.prisma.tarsPortalJob.findUniqueOrThrow({
        where: { id: lookupJob.id },
      });
      assert.equal(finished.status, "SUCCEEDED");
      assert.deepEqual(finished.result, {
        status: "CONFIRMED",
        did: "portal-did",
        receipt: "ref-1",
      });
      const deviceB = randomUUID();
      const workerB = deviceB + "." + randomUUID();
      await acceptance.enqueueAuthorizedReadJob({
        grantId: grant.id,
        companyId: company,
        deviceId: device,
        kind: "LOOKUP_AGREEMENT",
        agreement: "00999",
        harnessMatches: [
          {
            company,
            agreement: "00999",
            did: "other-did",
            receipt: "ref-2",
            active: true,
          },
        ],
      });
      assert.equal(
        await queue.claimNext(workerB, {
          acceptanceCompany: company,
          acceptanceDeviceId: deviceB,
        }),
        null,
      );
      const isolated = await queue.claimNext(workerId, {
        acceptanceCompany: company,
        acceptanceDeviceId: device,
      });
      assert.equal(isolated?.kind, "LOOKUP_AGREEMENT");
      const isolatedPayload =
        typeof isolated?.payload === "string"
          ? (JSON.parse(isolated.payload) as { agreement?: string })
          : (isolated?.payload as { agreement?: string } | undefined);
      assert.equal(isolatedPayload?.agreement, "00999");
      await runner.processJob({
        ...isolated!,
        payload: isolatedPayload,
      });
      await assert.rejects(
        () =>
          acceptance.enqueueAuthorizedReadJob({
            grantId: grant.id,
            companyId: company,
            deviceId: device,
            kind: "LOGIN",
            portalBaseUrl: "https://evil.example/portal",
          }),
        /PORTAL_DESTINATION_MISMATCH/,
      );
      const expired = await acceptance.issueReadOnlyGrant({
        companyId: company,
        deviceId: device,
        origin: ORIGIN,
        profileHash: "expired",
        operations: ["LOGIN"],
        expiresAt: new Date(Date.now() - 1000),
      });
      await assert.rejects(
        () =>
          acceptance.enqueueAuthorizedReadJob({
            grantId: expired.id,
            companyId: company,
            deviceId: device,
            kind: "LOGIN",
          }),
        /GRANT_NOT_AUTHORIZED/,
      );
      await assert.rejects(
        () =>
          acceptance.enqueueAuthorizedReadJob({
            grantId: grant.id,
            companyId: other,
            deviceId: device,
            kind: "LOOKUP_AGREEMENT",
            agreement: "00123",
          }),
        /GRANT_NOT_AUTHORIZED/,
      );
      const queuedBeforeRevoke = await acceptance.enqueueAuthorizedReadJob({
        grantId: grant.id,
        companyId: company,
        deviceId: device,
        kind: "LOGIN",
      });
      await acceptance.revokeGrant(grant.id);
      assert.equal(
        await queue.claimNext(workerId, {
          acceptanceCompany: company,
          acceptanceDeviceId: device,
        }),
        null,
      );
      assert.equal(
        (
          await app.prisma.tarsPortalJob.findUniqueOrThrow({
            where: { id: queuedBeforeRevoke.id },
          })
        ).status,
        "QUEUED",
      );
      assert.equal((await post("device-health")).json().data.poll, false);
      await acceptance.issueReadOnlyGrant({
        companyId: company,
        deviceId: randomUUID(),
        origin: ORIGIN,
        profileHash: "other-device",
        operations: ["LOGIN"],
        expiresAt: new Date(Date.now() + 3600000),
      });
      assert.equal((await post("device-health")).json().data.poll, false);
      fake = await startFakeTarsPortal();
      const liveGrant = await acceptance.issueReadOnlyGrant({
        companyId: company,
        deviceId: device,
        origin: ORIGIN,
        profileHash: "audit-pending",
        operations: ["LOGIN"],
        expiresAt: new Date(Date.now() + 3600000),
      });
      assert.equal((await post("device-health")).json().data.poll, true);
      const loginJob = await acceptance.enqueueAuthorizedReadJob({
        grantId: liveGrant.id,
        companyId: company,
        deviceId: device,
        kind: "LOGIN",
        portalBaseUrl: fake.baseUrl,
      });
      const loginClaim = await post("claim", { workerId });
      assert.equal(loginClaim.json().data.job.id, loginJob.id);
      let deliverOtp: ((code: string) => void) | null = null;
      const otpSource = {
        waitForCode: () =>
          new Promise<string | null>((resolve) => {
            deliverOtp = (code: string) => resolve(code);
          }),
      };
      const loginRunner = createWorkerRunner({
        transport,
        workerId,
        boundDeviceId: device,
        prisma: app.prisma,
        app,
        otpSource,
      });
      const runPromise = loginRunner.processJob(loginClaim.json().data.job);
      for (let i = 0; i < 80; i += 1) {
        const row = await app.prisma.tarsPortalAccount.findUniqueOrThrow({
          where: { companyId_portal: { companyId: company, portal: "TARS" } },
          select: { sessionStatus: true },
        });
        if (row.sessionStatus === "WAITING_OTP") break;
        await new Promise((r) => setTimeout(r, 250));
      }
      for (let i = 0; i < 40 && !deliverOtp; i += 1) {
        await new Promise((r) => setTimeout(r, 50));
      }
      assert.ok(deliverOtp);
      const challenge = await currentChallenge(app.prisma, company, "TARS");
      assert.ok(challenge);
      await storeStaffLoginOtp(app.prisma, company, "TARS", "123456", challenge.challengeId);
      deliverOtp?.("123456");
      await runPromise;
      const loginDone = await app.prisma.tarsPortalJob.findUniqueOrThrow({
        where: { id: loginJob.id },
      });
      assert.equal(loginDone.status, "SUCCEEDED");
      const reuseJob = await acceptance.enqueueAuthorizedReadJob({
        grantId: liveGrant.id,
        companyId: company,
        deviceId: device,
        kind: "LOGIN",
        portalBaseUrl: fake.baseUrl,
      });
      const reuseClaim = await post("claim", { workerId });
      assert.equal(reuseClaim.json().data.job.id, reuseJob.id);
      await loginRunner.processJob(reuseClaim.json().data.job);
      const reused = await app.prisma.tarsPortalJob.findUniqueOrThrow({
        where: { id: reuseJob.id },
      });
      assert.equal(reused.status, "SUCCEEDED");
      assert.equal((reused.result as { reused?: boolean }).reused, true);
      const wrongDevice = device + "." + randomUUID();
      assert.equal(
        (await post("heartbeat", { workerId, jobId: loginJob.id }, wrongDevice)).statusCode,
        403,
      );
    } finally {
      await shutdownBrowserContexts();
      await fake?.close();
      delete process.env.TARS_ACCEPTANCE_HARNESS;
      await app.close();
    }
  },
);