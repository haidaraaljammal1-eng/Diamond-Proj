import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { normalizedNameExtension } from "src/lib/db/prisma-extensions";
import { createPendingRentalRequestDeleteService } from "src/modules/contracts/pending-rental-request-delete.service";
import { bindIntegrationDatabase } from "tests/helpers/integration-harness";
import { companyId as testCompanyId } from "tests/helpers/operating-company";

const RUN =
  process.env.RUN_INTEGRATION === "true" && Boolean(process.env.TEST_DATABASE_URL);

if (!RUN) {
  test(
    "pending rental request delete integration skipped (set RUN_INTEGRATION=true and TEST_DATABASE_URL)",
    { skip: true },
  );
} else {
  describe("pending rental request delete — shared customer attachments", { concurrency: false }, () => {
    let prisma: PrismaClient;
    const run = `PRD${Date.now().toString(36).toUpperCase()}`;
    let adminUserId = 0;

    before(async () => {
      bindIntegrationDatabase();
      const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL! });
      const base = new PrismaClient({ adapter });
      await base.$connect();
      prisma = base.$extends(normalizedNameExtension) as unknown as PrismaClient;

      const { hashPassword } = await import("src/lib/security/password");
      const { normalizeEmail } = await import("src/lib/security/normalize");
      const user = await prisma.user.create({
        data: {
          email: normalizeEmail(`prd-admin-${run}@example.test`),
          name: "prd admin",
          status: "ACTIVE",
          passwordHash: await hashPassword("prd-admin-pass-123"),
        },
      });
      adminUserId = user.id;
    });

    after(async () => {
      await prisma.$disconnect();
    });

    test("FORM cancel preserves CustomerDocument-linked attachment; deletes contract-only attachment", async () => {
      const vehicle = await prisma.vehicle.create({
        data: {
          companyId: await testCompanyId(prisma),
          vehicleName: `PRD-V-${run}`,
          plateNumber: `P${run}`.slice(0, 20),
          dailyRate: 300,
          operationalStatus: "AVAILABLE",
        },
      });
      const customer = await prisma.customer.create({
        data: { name: `PRD Customer ${run}`, mobile: `+9715${run.slice(-7)}` },
      });

      const sharedAttachment = await prisma.attachment.create({
        data: {
          originalName: `prd-shared-${run}.png`,
          storageKey: `prd-shared-${run}.png`,
          mimeType: "image/png",
          size: 8,
        },
      });
      const contractOnlyAttachment = await prisma.attachment.create({
        data: {
          originalName: `prd-only-${run}.png`,
          storageKey: `prd-only-${run}.png`,
          mimeType: "image/png",
          size: 8,
        },
      });

      const contract = await prisma.contract.create({
        data: {
          companyId: await testCompanyId(prisma),
          contractNumber: `PRD-${run}`,
          status: "FORM",
          vehicleId: vehicle.id,
          customerId: customer.id,
          createdByUserId: adminUserId,
          priceType: "DAILY",
          rentalDays: 2,
          durationValue: 2,
          durationUnit: "DAY",
          agreedAmount: 600,
          collectionMode: "ELECTRONIC",
        },
      });

      await prisma.contractDocument.createMany({
        data: [
          {
            contractId: contract.id,
            type: "DRIVING_LICENSE",
            attachmentId: sharedAttachment.id,
          },
          {
            contractId: contract.id,
            type: "PASSPORT",
            attachmentId: contractOnlyAttachment.id,
          },
        ],
      });

      const customerDocument = await prisma.customerDocument.create({
        data: {
          customerId: customer.id,
          type: "DRIVING_LICENSE",
          attachmentId: sharedAttachment.id,
        },
      });

      const pendingDelete = createPendingRentalRequestDeleteService(prisma);
      const result = await pendingDelete.deletePendingRentalRequest(contract.id, {
        expectedVehicleId: vehicle.id,
      });

      assert.equal(result.contractNumber, contract.contractNumber);
      assert.equal(await prisma.contract.count({ where: { id: contract.id } }), 0);

      const sharedStill = await prisma.attachment.findUnique({ where: { id: sharedAttachment.id } });
      assert.ok(sharedStill, "shared attachment must remain when CustomerDocument still references it");

      const customerDocStill = await prisma.customerDocument.findUnique({
        where: { id: customerDocument.id },
      });
      assert.ok(customerDocStill);
      assert.equal(customerDocStill.attachmentId, sharedAttachment.id);

      const contractOnlyGone = await prisma.attachment.findUnique({
        where: { id: contractOnlyAttachment.id },
      });
      assert.equal(contractOnlyGone, null);

      await prisma.customerDocument.delete({ where: { id: customerDocument.id } });
      await prisma.attachment.deleteMany({
        where: { id: { in: [sharedAttachment.id, contractOnlyAttachment.id] } },
      });
      await prisma.customer.delete({ where: { id: customer.id } });
      await prisma.vehicle.delete({ where: { id: vehicle.id } });
    });

    test("SIGNED delete with succeeded CREATE records a non-executable CANCEL_RENTAL audit job", async () => {
      const companyId = await testCompanyId(prisma);
      const vehicle = await prisma.vehicle.create({
        data: {
          companyId,
          vehicleName: `PRD-CANCEL-${run}`,
          plateNumber: `C${run}`.slice(0, 20),
          dailyRate: 300,
          operationalStatus: "AVAILABLE",
        },
      });
      const customer = await prisma.customer.create({
        data: { name: `PRD Cancel ${run}`, mobile: `+9715${run.slice(-6)}1` },
      });
      const contract = await prisma.contract.create({
        data: {
          companyId,
          contractNumber: `PRD-CANCEL-${run}`,
          status: "SIGNED",
          vehicleId: vehicle.id,
          customerId: customer.id,
          createdByUserId: adminUserId,
          priceType: "DAILY",
          rentalDays: 2,
          durationValue: 2,
          durationUnit: "DAY",
          agreedAmount: 600,
          collectionMode: "ELECTRONIC",
        },
      });
      const integration = await prisma.tarsContractIntegration.create({
        data: { contractId: contract.id, externalRentalDid: `did-cancel-${run}` },
      });
      await prisma.tarsOperation.create({
        data: {
          contractId: contract.id,
          integrationId: integration.id,
          operationType: "CREATE_RENTAL",
          status: "SUCCEEDED",
          attemptNumber: 1,
        },
      });

      const pendingDelete = createPendingRentalRequestDeleteService(prisma);
      await pendingDelete.deletePendingRentalRequest(contract.id, {
        expectedVehicleId: vehicle.id,
      });

      const cancelJob = await prisma.tarsPortalJob.findFirst({
        where: { kind: "CANCEL_RENTAL", contractNumber: contract.contractNumber },
      });
      assert.ok(cancelJob);
      assert.equal(cancelJob?.contractId, null);
      assert.equal(cancelJob?.status, "FAILED");
      assert.equal(cancelJob?.errorCode, "TARS_CANCEL_REQUIRES_MANUAL");
      assert.equal(
        (cancelJob?.payload as { sourceContractId?: string }).sourceContractId,
        contract.id,
      );
      assert.equal(
        (cancelJob?.payload as { staffAuthorizedCancel?: boolean }).staffAuthorizedCancel,
        false,
      );
      assert.equal(
        (cancelJob?.payload as { localDeleteDoesNotAuthorizeCancel?: boolean })
          .localDeleteDoesNotAuthorizeCancel,
        true,
      );
      assert.equal(
        await prisma.tarsPortalJob.count({
          where: {
            kind: "CANCEL_RENTAL",
            contractNumber: contract.contractNumber,
            status: "QUEUED",
          },
        }),
        0,
      );

      await prisma.tarsPortalJob.deleteMany({ where: { id: cancelJob!.id } });
      await prisma.customer.delete({ where: { id: customer.id } });
      await prisma.vehicle.delete({ where: { id: vehicle.id } });
    });

    async function signedContract(label: string) {
      const companyId = await testCompanyId(prisma);
      const vehicle = await prisma.vehicle.create({
        data: {
          companyId,
          vehicleName: `PRD-${label}-${run}`,
          plateNumber: `${label}${run}`.slice(0, 20),
          dailyRate: 300,
          operationalStatus: "AVAILABLE",
        },
      });
      const customer = await prisma.customer.create({
        data: { name: `PRD ${label} ${run}`, mobile: `+9715${run.slice(-5)}${label.length}` },
      });
      const contract = await prisma.contract.create({
        data: {
          companyId,
          contractNumber: `PRD-${label}-${run}`,
          status: "SIGNED",
          vehicleId: vehicle.id,
          customerId: customer.id,
          createdByUserId: adminUserId,
          priceType: "DAILY",
          rentalDays: 1,
          durationValue: 1,
          durationUnit: "DAY",
          agreedAmount: 300,
          collectionMode: "ELECTRONIC",
        },
      });
      return { companyId, vehicle, customer, contract };
    }

    test("QUEUED, WAITING_INPUT, dry-run FAILED and running claim", async () => {
      const pendingDelete = createPendingRentalRequestDeleteService(prisma);

      const queued = await signedContract("Q");
      await prisma.tarsPortalJob.create({
        data: {
          companyId: queued.companyId,
          portal: "TARS",
          kind: "CREATE_RENTAL",
          status: "QUEUED",
          contractId: queued.contract.id,
          contractNumber: queued.contract.contractNumber,
          dedupeKey: `CREATE:${queued.contract.id}`,
          payload: {},
        },
      });
      await pendingDelete.deletePendingRentalRequest(queued.contract.id, {
        expectedVehicleId: queued.vehicle.id,
      });
      const queuedJob = await prisma.tarsPortalJob.findFirst({
        where: { contractNumber: queued.contract.contractNumber, kind: "CREATE_RENTAL" },
      });
      assert.equal(queuedJob?.status, "FAILED");
      assert.equal(queuedJob?.errorCode, "RENTAL_REQUEST_CANCELLED");
      assert.equal(
        await prisma.tarsPortalJob.count({
          where: { kind: "CANCEL_RENTAL", contractNumber: queued.contract.contractNumber },
        }),
        0,
      );

      const waiting = await signedContract("W");
      await prisma.tarsPortalJob.create({
        data: {
          companyId: waiting.companyId,
          portal: "TARS",
          kind: "CREATE_RENTAL",
          status: "WAITING_INPUT",
          contractId: waiting.contract.id,
          contractNumber: waiting.contract.contractNumber,
          externalRentalDid: `did-wait-${run}`,
          dedupeKey: `CREATE:${waiting.contract.id}`,
          payload: {},
        },
      });
      await pendingDelete.deletePendingRentalRequest(waiting.contract.id, {
        expectedVehicleId: waiting.vehicle.id,
      });
      const waitingCancel = await prisma.tarsPortalJob.findFirst({
        where: { kind: "CANCEL_RENTAL", contractNumber: waiting.contract.contractNumber },
      });
      assert.equal(waitingCancel?.status, "FAILED");
      assert.equal(waitingCancel?.errorCode, "TARS_CANCEL_REQUIRES_MANUAL");
      assert.equal(
        await prisma.tarsPortalJob.count({
          where: {
            kind: "CANCEL_RENTAL",
            contractNumber: waiting.contract.contractNumber,
            status: "QUEUED",
          },
        }),
        0,
      );

      const dry = await signedContract("D");
      await prisma.tarsPortalJob.create({
        data: {
          companyId: dry.companyId,
          portal: "TARS",
          kind: "CREATE_RENTAL",
          status: "FAILED",
          errorCode: "TARS_DRY_RUN",
          contractId: dry.contract.id,
          contractNumber: dry.contract.contractNumber,
          dedupeKey: `CREATE:${dry.contract.id}`,
          payload: {},
        },
      });
      await pendingDelete.deletePendingRentalRequest(dry.contract.id, {
        expectedVehicleId: dry.vehicle.id,
      });
      assert.equal(await prisma.contract.count({ where: { id: dry.contract.id } }), 0);

      const running = await signedContract("R");
      await prisma.tarsPortalJob.create({
        data: {
          companyId: running.companyId,
          portal: "TARS",
          kind: "CREATE_RENTAL",
          status: "RUNNING",
          lockedBy: "worker-claim",
          contractId: running.contract.id,
          contractNumber: running.contract.contractNumber,
          dedupeKey: `CREATE:${running.contract.id}`,
          payload: {},
        },
      });
      await assert.rejects(() =>
        pendingDelete.deletePendingRentalRequest(running.contract.id, {
          expectedVehicleId: running.vehicle.id,
        }),
      );
      assert.equal(await prisma.contract.count({ where: { id: running.contract.id } }), 1);
    });
  });
}
