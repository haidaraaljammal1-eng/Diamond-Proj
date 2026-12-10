import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { companyId as resolveCompanyId } from "tests/helpers/operating-company";
import { startFakeTarsPortal } from "tests/fixtures/fake-tars-portal/server";
import { createPortalJobQueue } from "src/modules/integrations/tars-portal/portal-job.queue";
import { buildWorkerDbApp, createDbWorkerTransport } from "src/tars-worker/transport/db.transport";
import { createWorkerRunner } from "src/tars-worker/runner";
import { createWorkerId } from "src/tars-worker/worker-id";
import { shutdownBrowserContexts } from "src/tars-worker/browser/context-manager";
import { storeStaffLoginOtp } from "src/modules/integrations/tars-portal/portal-login-otp";

const RUN =
  process.env.RUN_INTEGRATION === "true" && Boolean(process.env.TEST_DATABASE_URL);

if (!RUN) {
  test("tars worker login skipped", { skip: true });
} else {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;
  process.env.SCHEDULER_ENABLED = "false";
  process.env.TARS_SECRET_KEY =
    process.env.TARS_SECRET_KEY?.trim() || "integration-test-tars-secret-key-32c";
  process.env.TARS_PORTAL_SELECTORS_FILE = path.join(
    __dirname,
    "../fixtures/fake-tars-portal/selectors.json",
  );

  describe("tars worker login", { concurrency: false }, () => {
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
      await accounts.setCredentials(companyIdNum, "TARS", { username: "portal-user", password: "portal-pass" });
      await app.prisma.tarsPortalJob.deleteMany({ where: { companyId: companyIdNum, portal: "TARS" } });
      await app.prisma.tarsPortalAccount.updateMany({
        where: { companyId: companyIdNum, portal: "TARS" },
        data: {
          leaseOwner: null,
          leaseExpiresAt: null,
          sessionStatus: "LOGGED_OUT",
          dryRun: false,
        },
      });
    });

    after(async () => {
      await shutdownBrowserContexts();
      await fake.close();
      await app.close();
    });

    test("LOGIN succeeds after staff OTP handoff", async () => {
      const queue = createPortalJobQueue(app.prisma);
      const job = await queue.enqueue({
        companyId: companyIdNum,
        portal: "TARS",
        kind: "LOGIN",
        dedupeKey: `LOGIN-P5:${Date.now()}`,
        payload: { portalBaseUrl: fake.baseUrl },
      });
      const transport = createDbWorkerTransport(app);
      let deliverOtp: ((code: string) => void) | null = null;
      const otpSource = {
        waitForCode: () =>
          new Promise<string | null>((resolve) => {
            deliverOtp = (code: string) => resolve(code);
          }),
      };
      const runner = createWorkerRunner({
        transport,
        workerId: `${workerId}-login`,
        prisma: app.prisma,
        notify: app.notify,
        otpSource,
      });

      const runPromise = runner.runOnce();
      let waitingStatus = "LOGGED_OUT";
      for (let i = 0; i < 80; i += 1) {
        const waiting = await app.prisma.tarsPortalAccount.findUniqueOrThrow({
          where: { companyId_portal: { companyId: companyIdNum, portal: "TARS" } },
        });
        waitingStatus = waiting.sessionStatus;
        if (waitingStatus === "WAITING_OTP") break;
        await new Promise((r) => setTimeout(r, 250));
      }
      assert.equal(waitingStatus, "WAITING_OTP");
      for (let i = 0; i < 40 && !deliverOtp; i += 1) {
        await new Promise((r) => setTimeout(r, 50));
      }
      assert.ok(deliverOtp);
      await storeStaffLoginOtp(app.prisma, companyIdNum, "TARS", "123456");
      deliverOtp!("123456");
      const ran = await runPromise;
      assert.equal(ran, true);
      const row = await app.prisma.tarsPortalJob.findUniqueOrThrow({ where: { id: job.id } });
      assert.equal(row.status, "SUCCEEDED");
      const account = await app.prisma.tarsPortalAccount.findUniqueOrThrow({
        where: { companyId_portal: { companyId: companyIdNum, portal: "TARS" } },
      });
      assert.equal(account.sessionStatus, "ACTIVE");
      assert.equal(account.loginOtpEncrypted, null);
      assert.ok(account.sessionStateEncrypted);
    });
  });
}