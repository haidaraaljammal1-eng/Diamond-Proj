import { describe, test, before, after } from "node:test";
import assert from "node:assert/strict";
import { companyId as resolveCompanyId } from "tests/helpers/operating-company";
import {
  consumeLoginOtp,
  beginLoginChallenge,
  currentChallenge,
  clearLoginOtp,
  storeStaffLoginOtp,
} from "src/modules/integrations/tars-portal/portal-login-otp";

const RUN = process.env.RUN_INTEGRATION === "true" && Boolean(process.env.TEST_DATABASE_URL);

if (!RUN) {
  test("tars portal login otp skipped", { skip: true });
} else {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;
  process.env.TARS_SECRET_KEY =
    process.env.TARS_SECRET_KEY?.trim() || "integration-test-tars-secret-key-32c";

  describe("tars portal login otp persistence", () => {
    let prisma: Awaited<ReturnType<typeof import("src/app").buildApp>>["prisma"];
    let companyIdNum = 0;

    before(async () => {
      const { buildApp } = await import("src/app");
      const app = await buildApp({ disableScheduler: true });
      prisma = app.prisma;
      companyIdNum = await resolveCompanyId(prisma, "ELITE");
      const accounts = (
        await import("src/modules/integrations/tars-portal/portal-account.service")
      ).createPortalAccountService(prisma);
      await accounts.upsertAccount(companyIdNum, "TARS", { enabled: true });
    });

    after(async () => {
      await prisma.$disconnect();
    });

    async function open() {
      const workerId = crypto.randomUUID();
      const job = await prisma.tarsPortalJob.create({
        data: {
          companyId: companyIdNum,
          portal: "TARS",
          kind: "LOGIN",
          status: "RUNNING",
          payload: {},
          lockedBy: workerId,
          heartbeatAt: new Date(),
          dedupeKey: crypto.randomUUID(),
        },
      });
      await prisma.tarsPortalAccount.updateMany({
        where: { companyId: companyIdNum, portal: "TARS" },
        data: { leaseOwner: workerId, leaseExpiresAt: new Date(Date.now() + 300000) },
      });
      return { jobId: job.id, workerId, ...(await beginLoginChallenge(prisma, job.id, workerId)) };
    }
    const submit = (id: string) => storeStaffLoginOtp(prisma, companyIdNum, "TARS", "123456", id);
    test("unsolicited, cross-tenant, replaced and expired codes fail closed", async () => {
      await assert.rejects(submit(crypto.randomUUID()));
      const old = await open();
      const next = await open();
      await assert.rejects(submit(old.challengeId));
      await assert.rejects(
        storeStaffLoginOtp(prisma, companyIdNum + 1, "TARS", "123456", next.challengeId),
      );
      await clearLoginOtp(prisma, companyIdNum, "TARS", old);
      assert.equal(
        (await currentChallenge(prisma, companyIdNum, "TARS"))?.challengeId,
        next.challengeId,
      );
      await prisma.tarsPortalAccount.updateMany({
        where: { companyId: companyIdNum },
        data: { loginOtpExpiresAt: new Date(0) },
      });
      await assert.rejects(submit(next.challengeId));
      assert.equal(await consumeLoginOtp(prisma, companyIdNum, "TARS", next), null);
    });
    test("exactly one submit and one consume without extending the deadline", async () => {
      const c = await open();
      const results = await Promise.allSettled([submit(c.challengeId), submit(c.challengeId)]);
      assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
      const view = await currentChallenge(prisma, companyIdNum, "TARS");
      assert.equal(view?.expiresAt, c.expiresAt);
      assert.equal(view?.state, "verifying");
      assert.equal(
        await consumeLoginOtp(prisma, companyIdNum, "TARS", { ...c, workerId: "other" }),
        null,
      );
      const take = () => consumeLoginOtp(prisma, companyIdNum, "TARS", c);
      assert.equal((await Promise.all([take(), take()])).filter(Boolean).length, 1);
      await assert.rejects(submit(c.challengeId));
    });
    test("a terminated job cannot consume a pending code", async () => {
      const c = await open();
      await submit(c.challengeId);
      await prisma.tarsPortalJob.update({ where: { id: c.jobId }, data: { status: "FAILED" } });
      assert.equal(await consumeLoginOtp(prisma, companyIdNum, "TARS", c), null);
    });
  });
}
