import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "@prisma/client";
import { setTarsProviderForTests } from "src/modules/integrations/tars/tars.provider";
import {
  refreshPortalActiveCache,
  resetPortalActiveCacheForTests,
} from "src/modules/integrations/tars-portal/portal-active.cache";
import { createBackgroundRunner } from "src/worker/background-runner";
import { companyId as resolveCompanyId } from "tests/helpers/operating-company";
import { seedReadyIdentity } from "tests/helpers/public-identity";

const RUN =
  process.env.RUN_INTEGRATION === "true" && Boolean(process.env.TEST_DATABASE_URL);

if (!RUN) {
  test("tars lifecycle cycle skipped (RUN_INTEGRATION + TEST_DATABASE_URL)", { skip: true });
} else {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;
  delete process.env.DIAMOND_FRESH_DATABASE_CONFIRM;
  process.env.TARS_PORTAL_ENABLED = "true";

  describe("tars lifecycle cycle", { concurrency: false }, () => {
    let app: FastifyInstance;
    let prisma: PrismaClient;
    let runTarsCycle: () => Promise<unknown>;
    let uniqueId = 0;
    let eliteId = 0;
    const run = Date.now().toString(36).toUpperCase();
    const admin = { email: `tlc-admin-${run}@example.test`, password: "tlc-admin-pass-123" };
    let token = "";
    const PERMS = ["vehicles.read", "vehicles.manage", "contracts.read", "contracts.manage"];

    const auth = () => ({ authorization: `Bearer ${token}` });

    async function succeedPortalJobs() {
      const jobs = await prisma.tarsPortalJob.findMany({
        where: {
          status: { in: ["QUEUED", "RUNNING", "WAITING_INPUT", "WAITING_OTP"] },
        },
      });
      for (const job of jobs) {
        await prisma.tarsPortalJob.update({
          where: { id: job.id },
          data: {
            status: "SUCCEEDED",
            result: {
              externalRentalDid: `did-${job.kind}`,
              externalReference: `ref-${job.id.slice(0, 8)}`,
            },
          },
        });
      }
    }

    async function createVehicle(companyId: number, label: string) {
      const res = await app.inject({
        method: "POST",
        url: "/vehicles",
        headers: auth(),
        payload: {
          companyId,
          vehicleName: `TLC-${label}-${run}`,
          plateNumber: `T${run.slice(0, 4)}${label}`.slice(0, 20),
          dailyRate: 350,
        },
      });
      assert.equal(res.statusCode, 201, res.body);
      return res.json().data.id as number;
    }

    async function createOffer(
      vehicleId: number,
      collectionMode: "ELECTRONIC" | "CASH" = "ELECTRONIC",
    ) {
      const res = await app.inject({
        method: "POST",
        url: "/contracts/offers",
        headers: auth(),
        payload: {
          vehicleId,
          priceType: "DAILY",
          rentalDays: 2,
          agreedAmount: 800,
          collectionMode,
        },
      });
      assert.equal(res.statusCode, 201, res.body);
      return res.json().data.id as string;
    }

    before(async () => {
      process.env.SCHEDULER_ENABLED = "false";
      setTarsProviderForTests(undefined);
      const { buildApp } = await import("src/app");
      app = await buildApp();
      prisma = app.prisma;
      const runner = createBackgroundRunner(app);
      runTarsCycle = runner.runTarsCycle;

      uniqueId = await resolveCompanyId(prisma, "UNIQUE");
      eliteId = await resolveCompanyId(prisma, "ELITE");
      const accounts = (await import("src/modules/integrations/tars-portal/portal-account.service"))
        .createPortalAccountService(prisma);
      await accounts.upsertAccount(uniqueId, "TARS", { enabled: true });
      await accounts.upsertAccount(eliteId, "TARS", { enabled: true });
      resetPortalActiveCacheForTests();
      await refreshPortalActiveCache(prisma);

      const { hashPassword } = await import("src/lib/security/password");
      const { normalizeEmail } = await import("src/lib/security/normalize");
      const email = normalizeEmail(admin.email);
      const role = await prisma.role.upsert({
        where: { key: `tlc_admin_${run}` },
        update: {},
        create: { key: `tlc_admin_${run}`, name: "tlc admin" },
      });
      for (const key of PERMS) {
        const perm = await prisma.permission.upsert({
          where: { key },
          update: {},
          create: { key, category: key.split(".")[0], description: key },
        });
        await prisma.rolePermission.upsert({
          where: { roleId_permissionId: { roleId: role.id, permissionId: perm.id } },
          update: {},
          create: { roleId: role.id, permissionId: perm.id },
        });
      }
      const passwordHash = await hashPassword(admin.password);
      const user = await prisma.user.upsert({
        where: { email },
        update: { status: "ACTIVE", passwordHash },
        create: { email, name: "tlc admin", status: "ACTIVE", passwordHash },
      });
      await prisma.userRole.upsert({
        where: { userId_roleId: { userId: user.id, roleId: role.id } },
        update: {},
        create: { userId: user.id, roleId: role.id },
      });
      const login = await app.inject({
        method: "POST",
        url: "/auth/login",
        payload: { email: admin.email, password: admin.password },
      });
      assert.equal(login.statusCode, 200, login.body);
      token = login.json().data.accessToken as string;
    });

    after(async () => {
      setTarsProviderForTests(undefined);
      resetPortalActiveCacheForTests();
      process.env.TARS_PORTAL_ENABLED = "false";
      await app.close();
    });

    test("CREATE after rental link (ELECTRONIC + CASH), dedupe on re-issue, company isolation", async () => {
      for (const mode of ["ELECTRONIC", "CASH"] as const) {
        const vehicleId = await createVehicle(uniqueId, mode);
        const contractId = await createOffer(vehicleId, mode);
        await app.inject({
          method: "POST",
          url: `/contracts/${contractId}/rental-link`,
          headers: auth(),
        });
        const before = await prisma.tarsOperation.count({ where: { contractId } });
        await runTarsCycle();
        const afterCreate = await prisma.tarsOperation.count({
          where: { contractId, operationType: "CREATE_RENTAL" },
        });
        assert.equal(afterCreate, before + 1);

        await app.inject({
          method: "POST",
          url: `/contracts/${contractId}/rental-link`,
          headers: auth(),
        });
        await runTarsCycle();
        const afterReissue = await prisma.tarsOperation.count({
          where: { contractId, operationType: "CREATE_RENTAL" },
        });
        assert.equal(afterReissue, afterCreate);
        assert.equal(
          await prisma.tarsPortalJob.count({
            where: { contractId, kind: "CREATE_RENTAL" },
          }),
          1,
        );

        await succeedPortalJobs();
        await runTarsCycle();
        const succeeded = await prisma.tarsOperation.findFirst({
          where: { contractId, operationType: "CREATE_RENTAL", status: "SUCCEEDED" },
        });
        assert.ok(succeeded);
      }

      const eliteVehicle = await createVehicle(eliteId, "ISO");
      const eliteContract = await createOffer(eliteVehicle);
      await prisma.tarsPortalAccount.update({
        where: { companyId_portal: { companyId: eliteId, portal: "TARS" } },
        data: { enabled: false },
      });
      await refreshPortalActiveCache(prisma);
      await app.inject({
        method: "POST",
        url: `/contracts/${eliteContract}/rental-link`,
        headers: auth(),
      });
      await runTarsCycle();
      assert.equal(
        await prisma.tarsOperation.count({ where: { contractId: eliteContract } }),
        0,
      );
      await prisma.tarsPortalAccount.update({
        where: { companyId_portal: { companyId: eliteId, portal: "TARS" } },
        data: { enabled: true },
      });
      await refreshPortalActiveCache(prisma);
    });

    test("no UPDATE before CREATE; renewal_not_applied skipped", async () => {
      const vehicleId = await createVehicle(uniqueId, "UPD");
      const contractId = await createOffer(vehicleId);
      const previousEndAt = new Date();
      const renewal = await prisma.contractRenewal.create({
        data: {
          contractId,
          previousEndAt,
          newEndAt: new Date(previousEndAt.getTime() + 86_400_000),
          additionalDays: 1,
          additionalDurationValue: 1,
          additionalDurationUnit: "DAY",
          additionalAmount: 200,
          appliedAt: new Date(),
        },
      });
      await runTarsCycle();
      assert.equal(
        await prisma.tarsOperation.count({
          where: { contractId, operationType: "UPDATE_RENTAL" },
        }),
        0,
      );

      await prisma.domainOutboxEvent.create({
        data: {
          eventType: "contract.renewal_not_applied",
          aggregateType: "contract",
          aggregateId: contractId,
          dedupeKey: `renewal-block:${renewal.id}`,
          payload: { contractId, renewalId: renewal.id, paymentId: "pay-x" },
        },
      });
      await prisma.tarsOperation.create({
        data: {
          contractId,
          integrationId: (
            await prisma.tarsContractIntegration.create({ data: { contractId } })
          ).id,
          operationType: "CREATE_RENTAL",
          status: "SUCCEEDED",
          attemptNumber: 1,
        },
      });
      await runTarsCycle();
      assert.equal(
        await prisma.tarsOperation.count({
          where: { contractId, operationType: "UPDATE_RENTAL", correlationSubject: renewal.id },
        }),
        0,
      );
    });

    test("OPEN promote to ATTACH_RENTER after identity, concurrent cycle idempotency, refresh + portal off", async () => {
      const vehicleId = await createVehicle(uniqueId, "ATT");
      const contractId = await createOffer(vehicleId);
      const link = await app.inject({
        method: "POST",
        url: `/contracts/${contractId}/rental-link`,
        headers: auth(),
      });
      const rentalToken = link.json().data.link.token as string;
      await runTarsCycle();
      const job = await prisma.tarsPortalJob.findFirstOrThrow({
        where: { contractId, kind: "CREATE_RENTAL" },
      });
      assert.equal(job.stage, "OPEN");

      await seedReadyIdentity(app, rentalToken, { licenseNumber: "DL-ATT-1", expiryDate: "2030-01-01" });
      await app.inject({
        method: "POST",
        url: `/contracts/rental/${rentalToken}/form`,
        payload: {
          name: "Attach Renter",
          mobile: "+971500000099",
          nationality: "AE",
          passportNumber: "P-ATT",
        },
      });

      const stats = (await runTarsCycle()) as { attachPromoted: number };
      assert.ok(stats.attachPromoted >= 1);
      const promoted = await prisma.tarsPortalJob.findUniqueOrThrow({ where: { id: job.id } });
      assert.equal(promoted.stage, "ATTACH_RENTER");
      assert.equal((promoted.payload as { customerId?: number }).customerId! > 0, true);

      await Promise.all([runTarsCycle(), runTarsCycle()]);
      assert.equal(await prisma.tarsOperation.count({ where: { contractId } }), 1);

      await prisma.tarsPortalJob.update({
        where: { id: job.id },
        data: {
          status: "SUCCEEDED",
          result: { externalRentalDid: "did-attach-1", externalReference: "ref-attach" },
        },
      });
      await runTarsCycle();
      const integration = await prisma.tarsContractIntegration.findUnique({
        where: { contractId },
      });
      assert.equal(integration?.externalRentalDid, "did-attach-1");

      process.env.TARS_PORTAL_ENABLED = "false";
      const off = (await runTarsCycle()) as { createStarted: number };
      assert.equal(off.createStarted, 0);
      process.env.TARS_PORTAL_ENABLED = "true";
      await refreshPortalActiveCache(prisma);
    });

    test("RETURN then SETTLE enqueue for CLOSED rental after CREATE succeeded (ELECTRONIC)", async () => {
      const vehicleId = await createVehicle(uniqueId, "RSET");
      const contractId = await createOffer(vehicleId, "ELECTRONIC");
      const { normalizeEmail } = await import("src/lib/security/normalize");
      const user = await prisma.user.findFirstOrThrow({
        where: { email: normalizeEmail(admin.email) },
      });
      const customer = await prisma.customer.create({
        data: { name: `RSET ${run}`, mobile: `+9715${run.slice(-7)}` },
      });
      await prisma.contract.update({
        where: { id: contractId },
        data: { customerId: customer.id, status: "CLOSED" },
      });
      const carOutAt = new Date("2026-07-01T08:00:00.000Z");
      const carInAt = new Date("2026-07-02T18:00:00.000Z");
      await prisma.contractCarOut.create({
        data: {
          contractId,
          performedByUserId: user.id,
          occurredAt: carOutAt,
          mileageOut: 1000,
          fuelOut: "FULL",
        },
      });
      await prisma.contractCarIn.create({
        data: {
          contractId,
          occurredAt: carInAt,
          mileageIn: 1100,
          fuelIn: "3/4",
        },
      });
      await prisma.contractReconciliation.create({
        data: {
          contractId,
          chargesTotal: 0,
          finalAmount: 0,
          approvedAt: new Date(),
          approvedByUserId: user.id,
        },
      });
      const integration = await prisma.tarsContractIntegration.create({
        data: { contractId, externalRentalDid: `did-rset-${run}` },
      });
      await prisma.tarsOperation.create({
        data: {
          contractId,
          integrationId: integration.id,
          operationType: "CREATE_RENTAL",
          status: "SUCCEEDED",
          attemptNumber: 1,
        },
      });

      const cycle1 = (await runTarsCycle()) as { returnStarted: number };
      assert.ok(cycle1.returnStarted >= 1);
      assert.equal(
        await prisma.tarsPortalJob.count({ where: { contractId, kind: "RETURN_RENTAL" } }),
        1,
      );

      await prisma.tarsOperation.create({
        data: {
          contractId,
          integrationId: integration.id,
          operationType: "RETURN_RENTAL",
          status: "SUCCEEDED",
          attemptNumber: 1,
        },
      });

      const cycle2 = (await runTarsCycle()) as { settleStarted: number };
      assert.ok(cycle2.settleStarted >= 1);
      assert.equal(
        await prisma.tarsPortalJob.count({ where: { contractId, kind: "SETTLE_RENTAL" } }),
        1,
      );

      await prisma.customer.delete({ where: { id: customer.id } });
    });
  });
}