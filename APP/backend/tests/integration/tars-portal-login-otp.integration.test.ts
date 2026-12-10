import { describe, test, before, after } from "node:test";
import assert from "node:assert/strict";
import { companyId as resolveCompanyId } from "tests/helpers/operating-company";
import {
  consumeLoginOtp,
  peekLoginOtp,
  storeStaffLoginOtp,
} from "src/modules/integrations/tars-portal/portal-login-otp";

const RUN =
  process.env.RUN_INTEGRATION === "true" && Boolean(process.env.TEST_DATABASE_URL);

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
      const accounts = (await import("src/modules/integrations/tars-portal/portal-account.service"))
        .createPortalAccountService(prisma);
      await accounts.upsertAccount(companyIdNum, "TARS", { enabled: true });
    });

    after(async () => {
      await prisma.$disconnect();
    });

    test("expired OTP is cleared and not consumable", async () => {
      await storeStaffLoginOtp(prisma, companyIdNum, "TARS", "999999");
      await prisma.tarsPortalAccount.update({
        where: { companyId_portal: { companyId: companyIdNum, portal: "TARS" } },
        data: { loginOtpExpiresAt: new Date(Date.now() - 60_000) },
      });
      assert.equal(await peekLoginOtp(prisma, companyIdNum, "TARS"), null);
      assert.equal(await consumeLoginOtp(prisma, companyIdNum, "TARS"), null);
      const row = await prisma.tarsPortalAccount.findUniqueOrThrow({
        where: { companyId_portal: { companyId: companyIdNum, portal: "TARS" } },
      });
      assert.equal(row.loginOtpEncrypted, null);
    });

    test("concurrent consume grants the code once only", async () => {
      await storeStaffLoginOtp(prisma, companyIdNum, "TARS", "555555");
      const results = await Promise.all([
        consumeLoginOtp(prisma, companyIdNum, "TARS"),
        consumeLoginOtp(prisma, companyIdNum, "TARS"),
      ]);
      const granted = results.filter((r) => r !== null);
      assert.equal(granted.length, 1);
      assert.equal(granted[0], "555555");
      assert.equal(await consumeLoginOtp(prisma, companyIdNum, "TARS"), null);
    });

    test("peek does not consume and store overwrites prior OTP", async () => {
      await storeStaffLoginOtp(prisma, companyIdNum, "TARS", "111111");
      assert.equal(await peekLoginOtp(prisma, companyIdNum, "TARS"), "111111");
      assert.equal(await consumeLoginOtp(prisma, companyIdNum, "TARS"), "111111");
      await storeStaffLoginOtp(prisma, companyIdNum, "TARS", "222222");
      assert.equal(await consumeLoginOtp(prisma, companyIdNum, "TARS"), "222222");
    });
  });
}