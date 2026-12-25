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
import { createPendingRentalRequestDeleteService } from "src/modules/contracts/pending-rental-request-delete.service";
import { createPortalJobQueue } from "src/modules/integrations/tars-portal/portal-job.queue";
import { runCancelRentalFlow } from "src/tars-worker/flows/cancel-rental.flow";
import { portalConfirmationReady } from "src/modules/integrations/tars/uae-policy";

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
    let fake: Awaited<ReturnType<typeof startFakeTarsPortal>>;
    let companyA = 0;
    let companyB = 0;
    let adminUserId = 0;
    let token = "";
    let noOperateToken = "";
    const run = `P14-${Date.now().toString(36)}`;
    const admin = { email: `p14-admin-${run}@example.test`, password: "p14-admin-pass-123" };
    const reader = { email: `p14-read-${run}@example.test`, password: "p14-read-pass-123" };
    const PERMS = [
      "vehicles.read",
      "vehicles.manage",
      "contracts.read",
      "contracts.manage",
      "tars.operate",
      "tars.manage",
    ];

    const auth = (bearer = token) => ({ authorization: `Bearer ${bearer}` });

    before(async () => {
      fake = await startFakeTarsPortal();
      process.env.TARS_UNIQUE_BASE_URL = fake.baseUrl;
      process.env.FILE_STORAGE_DIR = mkdtempSync(path.join(os.tmpdir(), "p14-tars-"));
      const { buildApp } = await import("src/app");
      app = await buildApp();
      prisma = app.prisma;
      companyA = await resolveCompanyId(prisma, "UNIQUE");
      companyB = await resolveCompanyId(prisma, "ELITE");

      const accounts = (
        await import("src/modules/integrations/tars-portal/portal-account.service")
      ).createPortalAccountService(prisma);
      await accounts.upsertAccount(companyA, "TARS", { enabled: true, dryRun: true });
      await accounts.upsertAccount(companyB, "TARS", { enabled: true, dryRun: true });
      resetPortalActiveCacheForTests();
      await refreshPortalActiveCache(prisma);

      const { hashPassword } = await import("src/lib/security/password");
      const { normalizeEmail } = await import("src/lib/security/normalize");

      async function createUser(
        creds: { email: string; password: string },
        keys: string[],
        companies: number[],
      ) {
        const email = normalizeEmail(creds.email);
        const role = await prisma.role.create({
          data: { key: `p14_${email}`, name: email },
        });
        for (const key of keys) {
          const perm = await prisma.permission.upsert({
            where: { key },
            update: {},
            create: { key, category: key.split(".")[0]!, description: key },
          });
          await prisma.rolePermission.create({
            data: { roleId: role.id, permissionId: perm.id },
          });
        }
        const user = await prisma.user.create({
          data: {
            email,
            name: email,
            status: "ACTIVE",
            passwordHash: await hashPassword(creds.password),
          },
        });
        await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });
        return { user, companies };
      }

      const adminCreated = await createUser(admin, PERMS, [companyA, companyB]);
      adminUserId = adminCreated.user.id;
      const readerCreated = await createUser(
        reader,
        ["vehicles.read", "contracts.read"],
        [companyA],
      );
      process.env.TARS_OPERATOR_COMPANIES = JSON.stringify({
        [adminCreated.user.id]: [companyA],
        [readerCreated.user.id]: [companyA],
      });

      const login = await app.inject({
        method: "POST",
        url: "/auth/login",
        payload: { email: admin.email, password: admin.password },
      });
      assert.equal(login.statusCode, 200, login.body);
      token = login.json().data.accessToken as string;

      const readerLogin = await app.inject({
        method: "POST",
        url: "/auth/login",
        payload: { email: reader.email, password: reader.password },
      });
      assert.equal(readerLogin.statusCode, 200, readerLogin.body);
      noOperateToken = readerLogin.json().data.accessToken as string;
    });

    after(async () => {
      await fake.close();
      process.env.TARS_PORTAL_ENABLED = "false";
      await app.close();
    });

    async function seedContract(input: {
      companyId: number;
      label: string;
      status: "REVIEW" | "CLOSED" | "ACTIVE" | "RETOUT" | "SIGNED";
      carIn?: boolean;
      did?: string | null;
      manualRef?: string | null;
      createSucceeded?: boolean;
      returnSucceeded?: boolean;
      vehicleStatus?: "AVAILABLE" | "RENTED";
    }) {
      const vehicle = await prisma.vehicle.create({
        data: {
          companyId: input.companyId,
          vehicleName: `P14-${input.label}-${run}`,
          plateNumber: `${input.label}${run}`.slice(0, 20),
          dailyRate: 200,
          operationalStatus: input.vehicleStatus ?? "AVAILABLE",
        },
      });
      const customer = await prisma.customer.create({
        data: { name: `P14 ${input.label} ${run}`, mobile: `+9715${String(Date.now()).slice(-8)}` },
      });
      const contract = await prisma.contract.create({
        data: {
          companyId: input.companyId,
          contractNumber: `P14-${input.label}-${run}`,
          status: input.status,
          vehicleId: vehicle.id,
          customerId: customer.id,
          createdByUserId: adminUserId,
          priceType: "DAILY",
          rentalDays: 1,
          durationValue: 1,
          durationUnit: "DAY",
          agreedAmount: 200,
          collectionMode: "ELECTRONIC",
          manualTarsReference: input.manualRef ?? null,
        },
      });
      if (input.carIn) {
        await prisma.contractCarIn.create({
          data: {
            contractId: contract.id,
            occurredAt: new Date(),
            mileageIn: 1200,
            fuelIn: "FULL",
          },
        });
      }
      const integration = await prisma.tarsContractIntegration.create({
        data: {
          contractId: contract.id,
          externalRentalDid: input.did === undefined ? `did-${input.label}-${run}` : input.did,
        },
      });
      if (input.createSucceeded) {
        await prisma.tarsOperation.create({
          data: {
            contractId: contract.id,
            integrationId: integration.id,
            operationType: "CREATE_RENTAL",
            status: "SUCCEEDED",
            attemptNumber: 1,
          },
        });
      }
      if (input.returnSucceeded) {
        await prisma.tarsOperation.create({
          data: {
            contractId: contract.id,
            integrationId: integration.id,
            operationType: "RETURN_RENTAL",
            status: "SUCCEEDED",
            attemptNumber: 1,
          },
        });
      }
      return { vehicle, customer, contract, integration };
    }

    test("vehicle open TARS warning is company-scoped and non-blocking", async () => {
      const seeded = await seedContract({
        companyId: companyA,
        label: "WARN",
        status: "REVIEW",
        carIn: true,
        manualRef: "MANUAL-REF",
      });

      const warnA = await findVehicleOpenTarsAgreement(prisma, {
        companyId: companyA,
        vehicleId: seeded.vehicle.id,
      });
      assert.ok(warnA);
      assert.equal(warnA?.contractId, seeded.contract.id);

      const warnB = await findVehicleOpenTarsAgreement(prisma, {
        companyId: companyB,
        vehicleId: seeded.vehicle.id,
      });
      assert.equal(warnB, null);

      const res = await app.inject({
        method: "GET",
        url: `/vehicles/${seeded.vehicle.id}/tars-open-agreement`,
        headers: auth(),
      });
      assert.equal(res.statusCode, 200, res.body);
      const body = res.json() as { data: { contractNumber: string; canViewContract: boolean } | null };
      assert.equal(body.data?.contractNumber, seeded.contract.contractNumber);
      assert.equal(body.data?.canViewContract, true);

      const offer = await app.inject({
        method: "POST",
        url: "/contracts/offers",
        headers: auth(),
        payload: {
          vehicleId: seeded.vehicle.id,
          priceType: "DAILY",
          rentalDays: 1,
          agreedAmount: 200,
          collectionMode: "ELECTRONIC",
        },
      });
      assert.equal(offer.statusCode, 201, offer.body);
    });

    test("RETURN_RENTAL execute is staff-close only", async () => {
      const tars = createTarsIntegrationService(app);
      const seeded = await seedContract({
        companyId: companyA,
        label: "BLK",
        status: "REVIEW",
        carIn: true,
        createSucceeded: true,
      });
      await assert.rejects(
        () => tars.execute(seeded.contract.id, "RETURN_RENTAL", { idempotencyKey: `blk-${run}` }),
        /TARS_CLOSE_STAFF_ONLY|staff Close TARS/i,
      );
      await assert.rejects(
        () => tars.execute(seeded.contract.id, "CANCEL_RENTAL", { idempotencyKey: `can-${run}` }),
        /TARS_CANCEL_ENQUEUE_ONLY|do not authorize TARS cancellation/i,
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
      const missingDid = evaluateTarsCloseEligibility({
        portalEnabled: true,
        portalConfigured: true,
        carInId: "in",
        externalRentalDid: null,
        manualTarsReference: "ref",
        returnRentalStatus: "NOT_STARTED",
        createRentalStatus: "NOT_STARTED",
        returnInFlight: false,
        returnUncertain: false,
      });
      assert.equal(missingDid.eligible, false);
      assert.ok(missingDid.reasons.includes("MANUAL_REFERENCE_WITHOUT_DID"));
    });

    test("staff close after Car-In and after financial CLOSED; no auto close jobs", async () => {
      await refreshPortalActiveCache(prisma);
      const afterCarIn = await seedContract({
        companyId: companyA,
        label: "CIN",
        status: "REVIEW",
        carIn: true,
        createSucceeded: true,
        vehicleStatus: "AVAILABLE",
      });
      assert.equal(
        await prisma.tarsPortalJob.count({
          where: { contractId: afterCarIn.contract.id, kind: { in: ["RETURN_RENTAL", "SETTLE_RENTAL"] } },
        }),
        0,
      );

      const close = await app.inject({
        method: "POST",
        url: `/contracts/${afterCarIn.contract.id}/tars/close`,
        headers: { ...auth(), "idempotency-key": `close-cin-${run}` },
        payload: { confirmed: true },
      });
      assert.equal(close.statusCode, 200, close.body);
      const returnJobs = await prisma.tarsPortalJob.count({
        where: { contractId: afterCarIn.contract.id, kind: "RETURN_RENTAL" },
      });
      assert.equal(returnJobs, 1);
      assert.equal(
        await prisma.tarsPortalJob.count({
          where: { contractId: afterCarIn.contract.id, kind: "SETTLE_RENTAL" },
        }),
        0,
      );

      const closed = await seedContract({
        companyId: companyA,
        label: "FIN",
        status: "CLOSED",
        carIn: true,
        createSucceeded: true,
      });
      await prisma.contractReconciliation.create({
        data: {
          contractId: closed.contract.id,
          chargesTotal: 0,
          finalAmount: 0,
          approvedAt: new Date(),
          approvedByUserId: adminUserId,
        },
      });
      assert.equal(
        await prisma.tarsPortalJob.count({
          where: { contractId: closed.contract.id, kind: "RETURN_RENTAL" },
        }),
        0,
      );
      const closeClosed = await app.inject({
        method: "POST",
        url: `/contracts/${closed.contract.id}/tars/close`,
        headers: { ...auth(), "idempotency-key": `close-fin-${run}` },
        payload: { confirmed: true },
      });
      assert.equal(closeClosed.statusCode, 200, closeClosed.body);
    });

    test("manual linked agreement can staff-close when DID is verified", async () => {
      await refreshPortalActiveCache(prisma);
      const seeded = await seedContract({
        companyId: companyA,
        label: "MAN",
        status: "REVIEW",
        carIn: true,
        manualRef: "TARS-MANUAL-1",
        createSucceeded: false,
      });
      const state = await app.inject({
        method: "GET",
        url: `/contracts/${seeded.contract.id}/tars`,
        headers: auth(),
      });
      assert.equal(state.statusCode, 200, state.body);
      const closeAction = (state.json() as { data: { tars: { closeAction?: { eligible: boolean } } } })
        .data.tars.closeAction;
      assert.equal(closeAction?.eligible, true);

      const close = await app.inject({
        method: "POST",
        url: `/contracts/${seeded.contract.id}/tars/close`,
        headers: { ...auth(), "idempotency-key": `close-man-${run}` },
        payload: { confirmed: true },
      });
      assert.equal(close.statusCode, 200, close.body);
    });

    test("duplicate and concurrent close requests do not double-submit", async () => {
      await refreshPortalActiveCache(prisma);
      const seeded = await seedContract({
        companyId: companyA,
        label: "DUP",
        status: "REVIEW",
        carIn: true,
        createSucceeded: true,
      });
      const first = await app.inject({
        method: "POST",
        url: `/contracts/${seeded.contract.id}/tars/close`,
        headers: { ...auth(), "idempotency-key": `close-dup-${run}` },
        payload: { confirmed: true },
      });
      assert.equal(first.statusCode, 200, first.body);
      const replay = await app.inject({
        method: "POST",
        url: `/contracts/${seeded.contract.id}/tars/close`,
        headers: { ...auth(), "idempotency-key": `close-dup-${run}` },
        payload: { confirmed: true },
      });
      assert.equal(replay.statusCode, 200, replay.body);
      const concurrent = await Promise.all([
        app.inject({
          method: "POST",
          url: `/contracts/${seeded.contract.id}/tars/close`,
          headers: { ...auth(), "idempotency-key": `close-dup-b-${run}` },
          payload: { confirmed: true },
        }),
        app.inject({
          method: "POST",
          url: `/contracts/${seeded.contract.id}/tars/close`,
          headers: { ...auth(), "idempotency-key": `close-dup-c-${run}` },
          payload: { confirmed: true },
        }),
      ]);
      for (const res of concurrent) {
        assert.ok([200, 409].includes(res.statusCode), res.body);
      }
      assert.equal(
        await prisma.tarsPortalJob.count({
          where: { contractId: seeded.contract.id, kind: "RETURN_RENTAL" },
        }),
        1,
      );
    });

    test("unauthorized staff and cross-company close are rejected", async () => {
      await refreshPortalActiveCache(prisma);
      const local = await seedContract({
        companyId: companyA,
        label: "AUTH",
        status: "REVIEW",
        carIn: true,
        createSucceeded: true,
      });
      const denied = await app.inject({
        method: "POST",
        url: `/contracts/${local.contract.id}/tars/close`,
        headers: { ...auth(noOperateToken), "idempotency-key": `close-deny-${run}` },
        payload: { confirmed: true },
      });
      assert.equal(denied.statusCode, 403, denied.body);

      const foreign = await seedContract({
        companyId: companyB,
        label: "XCO",
        status: "REVIEW",
        carIn: true,
        createSucceeded: true,
      });
      const cross = await app.inject({
        method: "POST",
        url: `/contracts/${foreign.contract.id}/tars/close`,
        headers: { ...auth(), "idempotency-key": `close-xco-${run}` },
        payload: { confirmed: true },
      });
      assert.equal(cross.statusCode, 403, cross.body);
    });

    test("uncertain RETURN outcome blocks another close submit", async () => {
      await refreshPortalActiveCache(prisma);
      const seeded = await seedContract({
        companyId: companyA,
        label: "UNC",
        status: "REVIEW",
        carIn: true,
        createSucceeded: true,
      });
      await prisma.tarsPortalJob.create({
        data: {
          companyId: companyA,
          portal: "TARS",
          kind: "RETURN_RENTAL",
          status: "FAILED",
          errorCode: "UNKNOWN_OUTCOME",
          contractId: seeded.contract.id,
          contractNumber: seeded.contract.contractNumber,
          dedupeKey: `RETURN_UNCERTAIN:${seeded.contract.id}`,
          payload: { submissionIntent: { phase: "RETURN", recordedAt: new Date().toISOString() } },
        },
      });
      const close = await app.inject({
        method: "POST",
        url: `/contracts/${seeded.contract.id}/tars/close`,
        headers: { ...auth(), "idempotency-key": `close-unc-${run}` },
        payload: { confirmed: true },
      });
      assert.equal(close.statusCode, 409, close.body);
    });

    test("pending rental delete records cancel intent without a claimable job", async () => {
      const seeded = await seedContract({
        companyId: companyA,
        label: "DEL",
        status: "SIGNED",
        createSucceeded: true,
      });
      const pendingDelete = createPendingRentalRequestDeleteService(prisma);
      await pendingDelete.deletePendingRentalRequest(seeded.contract.id, {
        expectedVehicleId: seeded.vehicle.id,
      });
      const cancelJob = await prisma.tarsPortalJob.findFirst({
        where: { kind: "CANCEL_RENTAL", contractNumber: seeded.contract.contractNumber },
      });
      assert.ok(cancelJob);
      assert.equal(cancelJob?.status, "FAILED");
      assert.equal(cancelJob?.errorCode, "TARS_CANCEL_REQUIRES_MANUAL");
      const queue = createPortalJobQueue(prisma);
      const claimed = await queue.claimNext(`p14-cancel-${run}`);
      assert.notEqual(claimed?.id, cancelJob?.id);
      const flow = await runCancelRentalFlow(cancelJob!, {
        transport: {} as never,
        workerId: "p14",
      });
      assert.equal(flow.errorCode, "TARS_CANCEL_NOT_STAFF_AUTHORIZED");
      assert.equal(portalConfirmationReady(), false);
    });
  });
}
