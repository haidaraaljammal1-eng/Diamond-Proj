import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "@prisma/client";
import { companyId as resolveCompanyId } from "tests/helpers/operating-company";
import { startFakeTarsPortal } from "tests/fixtures/fake-tars-portal/server";
import {
  refreshPortalActiveCache,
  resetPortalActiveCacheForTests,
} from "src/modules/integrations/tars-portal/portal-active.cache";
import { createTarsIntegrationService } from "src/modules/integrations/tars/tars.service";
import { evaluateTarsCloseEligibility } from "src/modules/integrations/tars/tars-close-eligibility";
import { findVehicleOpenTarsAgreement } from "src/modules/integrations/tars/tars-vehicle-custody-warning";

const RUN = process.env.RUN_INTEGRATION === "true" && Boolean(process.env.TEST_DATABASE_URL);

if (!RUN) {
  test("tars phase14 integration skipped (RUN_INTEGRATION + TEST_DATABASE_URL)", { skip: true });
} else {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;
  process.env.SCHEDULER_ENABLED = "false";
  process.env.TARS_PORTAL_ENABLED = "true";

  describe("Phase 14 TARS lifecycle safeguards", { concurrency: false }, () => {
    let app: FastifyInstance;
    let prisma: PrismaClient;
    let companyA = 0;
    let companyB = 0;
    let adminUserId = 0;
    let token = "";
    const run = `P14-${Date.now().toString(36)}`;
    const admin = { email: `p14-admin-${run}@example.test`, password: "p14-admin-pass-123" };
    const PERMS = [
      "vehicles.read",
      "contracts.read",
      "contracts.manage",
      "tars.operate",
    ];

    before(async () => {
      await startFakeTarsPortal();
      process.env.FILE_STORAGE_DIR = mkdtempSync(path.join(os.tmpdir(), "p14-tars-"));
      const { buildApp } = await import("src/app");
      app = await buildApp();
      prisma = app.prisma;
      companyA = await resolveCompanyId(prisma, "UNIQUE");
      companyB = await resolveCompanyId(prisma, "DEMO");
      resetPortalActiveCacheForTests();
      await refreshPortalActiveCache(prisma);

      const { hashPassword } = await import("src/lib/security/password");
      const { normalizeEmail } = await import("src/lib/security/normalize");
      const email = normalizeEmail(admin.email);
      const role = await prisma.role.upsert({
        where: { key: `p14_admin_${run}` },
        update: {},
        create: { key: `p14_admin_${run}`, name: "p14 admin" },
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
      const user = await prisma.user.upsert({
        where: { email },
        update: { status: "ACTIVE" },
        create: {
          email,
          name: "P14 Admin",
          status: "ACTIVE",
          passwordHash: await hashPassword(admin.password),
        },
      });
      adminUserId = user.id;
      process.env.TARS_OPERATOR_COMPANIES = JSON.stringify({ [user.id]: [companyA] });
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
      process.env.TARS_PORTAL_ENABLED = "false";
      await app.close();
    });

    test("vehicle open TARS warning is company-scoped", async () => {
      const vehicleA = await prisma.vehicle.create({
        data: {
          companyId: companyA,
          vehicleName: `P14-W-A-${run}`,
          plateNumber: `PA${run.slice(-6)}`,
          dailyRate: 200,
          operationalStatus: "AVAILABLE",
        },
      });
      const customer = await prisma.customer.create({
        data: { name: `P14 ${run}`, mobile: `+9715${run.slice(-7)}` },
      });
      const contract = await prisma.contract.create({
        data: {
          companyId: companyA,
          contractNumber: `P14-OPEN-${run}`,
          status: "REVIEW",
          vehicleId: vehicleA.id,
          customerId: customer.id,
          createdByUserId: adminUserId,
          priceType: "DAILY",
          rentalDays: 1,
          durationValue: 1,
          durationUnit: "DAY",
          agreedAmount: 200,
          collectionMode: "ELECTRONIC",
          manualTarsReference: "MANUAL-REF",
        },
      });
      const integration = await prisma.tarsContractIntegration.create({
        data: { contractId: contract.id, externalRentalDid: `did-open-${run}` },
      });
      const warnA = await findVehicleOpenTarsAgreement(prisma, {
        companyId: companyA,
        vehicleId: vehicleA.id,
      });
      assert.ok(warnA);
      assert.equal(warnA?.contractId, contract.id);

      const warnB = await findVehicleOpenTarsAgreement(prisma, {
        companyId: companyB,
        vehicleId: vehicleA.id,
      });
      assert.equal(warnB, null);

      const res = await app.inject({
        method: "GET",
        url: `/vehicles/${vehicleA.id}/tars-open-agreement`,
        headers: { authorization: `Bearer ${token}` },
      });
      assert.equal(res.statusCode, 200);
      const body = res.json() as { data: { contractNumber: string } | null };
      assert.equal(body.data?.contractNumber, contract.contractNumber);
    });

    test("RETURN_RENTAL execute is staff-close only", async () => {
      const tars = createTarsIntegrationService(app);
      const vehicle = await prisma.vehicle.create({
        data: {
          companyId: companyA,
          vehicleName: `P14-BLK-${run}`,
          plateNumber: `PB${run.slice(-6)}`,
          dailyRate: 200,
          operationalStatus: "AVAILABLE",
        },
      });
      const customer = await prisma.customer.create({
        data: { name: `P14 blk ${run}`, mobile: `+9715${run.slice(-6)}9` },
      });
      const contract = await prisma.contract.create({
        data: {
          companyId: companyA,
          contractNumber: `P14-BLK-${run}`,
          status: "REVIEW",
          vehicleId: vehicle.id,
          customerId: customer.id,
          createdByUserId: adminUserId,
          priceType: "DAILY",
          rentalDays: 1,
          durationValue: 1,
          durationUnit: "DAY",
          agreedAmount: 200,
          collectionMode: "ELECTRONIC",
        },
      });
      await prisma.tarsContractIntegration.create({
        data: { contractId: contract.id, externalRentalDid: `did-blk-${run}` },
      });

      await assert.rejects(
        () => tars.execute(contract.id, "RETURN_RENTAL", { idempotencyKey: `blk-${run}` }),
        /TARS_CLOSE_STAFF_ONLY|staff Close TARS/i,
      );
    });

    test("manual registration close eligibility without CREATE success", () => {
      const eligible = evaluateTarsCloseEligibility({
        portalEnabled: true,
        portalConfigured: true,
        carInId: "in",
        externalRentalDid: "did-m",
        manualTarsReference: "ref",
        returnRentalStatus: "NOT_STARTED",
        createRentalStatus: "NOT_STARTED",
        returnInFlight: false,
        returnUncertain: false,
      });
      assert.equal(eligible.eligible, true);
    });
  });
}