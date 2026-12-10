import { describe, test } from "node:test";
import assert from "node:assert/strict";

const RUN =
  process.env.RUN_INTEGRATION === "true" && Boolean(process.env.TEST_DATABASE_URL);

if (!RUN) {
  test("renter otp skipped", { skip: true });
} else {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;
  process.env.TARS_SECRET_KEY =
    process.env.TARS_SECRET_KEY?.trim() || "integration-test-tars-secret-key-32c";

  describe("portal renter otp", () => {
    test("consume is single-use", async () => {
      const { buildApp } = await import("src/app");
      const app = await buildApp({ disableScheduler: true });
      const { companyId } = await import("tests/helpers/operating-company");
      const companyIdNum = await companyId(app.prisma, "ELITE");
      const job = await app.prisma.tarsPortalJob.create({
        data: {
          companyId: companyIdNum,
          portal: "TARS",
          kind: "CREATE_RENTAL",
          dedupeKey: `OTP-TEST:${Date.now()}`,
          payload: {},
        },
      });
      const { storeJobRenterOtp, consumeJobRenterOtp } = await import(
        "src/modules/integrations/tars-portal/portal-renter-otp"
      );
      await storeJobRenterOtp(app.prisma, job.id, "998877");
      assert.equal(await consumeJobRenterOtp(app.prisma, job.id), "998877");
      assert.equal(await consumeJobRenterOtp(app.prisma, job.id), null);
      await app.prisma.tarsPortalJob.delete({ where: { id: job.id } });
      await app.close();
    });
  });
}