import { describe, test, before, after } from "node:test";
import assert from "node:assert/strict";
import { companyId as resolveCompanyId } from "tests/helpers/operating-company";

const RUN =
  process.env.RUN_INTEGRATION === "true" && Boolean(process.env.TEST_DATABASE_URL);

if (!RUN) {
  test("tars fines cycle skipped", { skip: true });
} else {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;
  process.env.TARS_PORTAL_ENABLED = "true";
  process.env.TARS_PORTAL_FINES_ENABLED = "true";

  describe("tars fines cycle", () => {
    let app: Awaited<ReturnType<typeof import("src/app").buildApp>>;
    let eliteId = 0;
    let uniqueId = 0;

    before(async () => {
      const { buildApp } = await import("src/app");
      app = await buildApp({ disableScheduler: true });
      eliteId = await resolveCompanyId(app.prisma, "ELITE");
      uniqueId = await resolveCompanyId(app.prisma, "UNIQUE");
      const accounts = (await import("src/modules/integrations/tars-portal/portal-account.service"))
        .createPortalAccountService(app.prisma);
      await accounts.upsertAccount(eliteId, "SALIK", { enabled: true });
      await accounts.upsertAccount(uniqueId, "SALIK", { enabled: true });
      await app.prisma.tarsFineSyncState.deleteMany({
        where: { companyId: { in: [eliteId, uniqueId] } },
      });
      await app.prisma.tarsPortalJob.deleteMany({
        where: { companyId: { in: [eliteId, uniqueId] }, kind: { in: ["PULL_SALIK", "PULL_FINES"] } },
      });
    });

    after(async () => {
      await app.prisma.tarsPortalJob.deleteMany({
        where: { companyId: { in: [eliteId, uniqueId] }, kind: { in: ["PULL_SALIK", "PULL_FINES"] } },
      });
      await app.close();
    });

    test("enqueues per-company pull jobs when scheduler would be disabled", async () => {
      const { createTarsFinesCycle } = await import(
        "src/modules/integrations/tars-portal/fines/tars-fines.cycle"
      );
      const cycle = createTarsFinesCycle(app);
      const result = await cycle.runTarsFinesCycle();
      assert.ok(result.jobsEnqueued >= 2);
      const eliteJobs = await app.prisma.tarsPortalJob.count({
        where: { companyId: eliteId, kind: "PULL_SALIK" },
      });
      const uniqueJobs = await app.prisma.tarsPortalJob.count({
        where: { companyId: uniqueId, kind: "PULL_SALIK" },
      });
      assert.ok(eliteJobs >= 1);
      assert.ok(uniqueJobs >= 1);
    });
  });
}