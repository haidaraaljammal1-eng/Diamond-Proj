import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "@prisma/client";
import { companyId as testCompanyId } from "tests/helpers/operating-company";
import { sumFils } from "src/modules/money/fils";
import { mapRoadLiabilityTypeToReconLineType } from "src/modules/contracts/contracts-road-liability-charge";
import { paymentStoredAmountToStripeMinorUnits } from "src/modules/money/fils";

const RUN =
  process.env.RUN_INTEGRATION === "true" && Boolean(process.env.TEST_DATABASE_URL);

if (!RUN) {
  test("fils financial integration skipped", { skip: true });
} else {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;

  describe("fils financial path", { concurrency: false }, () => {
    let app: FastifyInstance;
    let prisma: PrismaClient;
    const run = Date.now().toString(36).toUpperCase();
    const admin = {
      email: `fils-admin-${run}@example.test`,
      password: "fils-admin-pass-123",
    };
    let adminToken = "";
    let adminUserId = 0;
    let vehicleId = 0;
    let customerId = 0;

    async function seedAdmin() {
      const { hashPassword } = await import("src/lib/security/password");
      const { normalizeEmail } = await import("src/lib/security/normalize");
      const email = normalizeEmail(admin.email);
      const role = await prisma.role.upsert({
        where: { key: `fils_admin_${run}` },
        update: {},
        create: { key: `fils_admin_${run}`, name: `fils_admin_${run}` },
      });
      for (const key of [
        "violations.read",
        "violations.charge",
        "vehicles.read",
        "vehicles.manage",
        "contracts.read",
        "contracts.manage",
        "contracts.reconcile",
        "invoices.read",
        "finance.read",
      ]) {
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
      await prisma.user.create({
        data: { email, name: "fils-admin", status: "ACTIVE", passwordHash },
      });
      const user = await prisma.user.findUniqueOrThrow({ where: { email } });
      adminUserId = user.id;
      await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });
    }

    before(async () => {
      const { env } = await import("src/config/env");
      if (!/haidara_test(?:\?|$)/.test(env.DATABASE_URL)) {
        throw new Error("fils financial integration refuses to run unless DATABASE_URL is haidara_test");
      }
      const { buildApp } = await import("src/app");
      app = await buildApp();
      prisma = app.prisma;
      await seedAdmin();
      const login = await app.inject({
        method: "POST",
        url: "/auth/login",
        payload: admin,
      });
      assert.equal(login.statusCode, 200, login.body);
      adminToken = login.json().data.accessToken as string;
      const created = await app.inject({
        method: "POST",
        url: "/vehicles",
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          companyId: await testCompanyId(prisma),
          vehicleName: `Fils Patrol ${run}`,
          plateNumber: `FL ${run} A`,
          modelYear: 2024,
          color: "White",
        },
      });
      assert.equal(created.statusCode, 201, created.body);
      vehicleId = created.json().data.id as number;
      customerId = (await prisma.customer.create({ data: { name: `Fils Customer ${run}` } })).id;
    });

    after(async () => {
      await app.close();
    });

    test("stores exact fils amounts and keeps zero as history only", async () => {
      const { createRoadLiabilityService } = await import(
        "src/modules/road-liabilities/road-liability.service"
      );
      const service = createRoadLiabilityService(app);
      const amounts = [0, 1, 50, 275, 400, 420, 600, 630, 1250];
      const stored: number[] = [];

      for (const [index, amount] of amounts.entries()) {
        const result = await service.ingestRoadObservation({
          sourceKey: "SALIK",
          authoritative: true,
          externalEventId: `fils-${run}-${amount}`,
          eventType: amount === 1250 ? "SALIK_PARKING" : "SALIK_TOLL",
          vehicleId,
          occurredAt: new Date(`2026-08-01T10:${String(index).padStart(2, "0")}:00.000Z`),
          amount,
          currency: "AED",
          externalReference: `FILS-${run}-${amount}`,
        });
        const observation = await prisma.roadLiabilityObservation.findUniqueOrThrow({
          where: { id: result.observationId },
        });
        assert.equal(observation.amount, amount);
        if (amount === 0) {
          assert.equal(result.liabilityId, null);
          assert.equal(observation.liabilityId, null);
          const charges = await prisma.roadLiabilityCustomerCharge.count({
            where: { roadLiability: { observations: { some: { id: observation.id } } } },
          });
          assert.equal(charges, 0);
        } else {
          assert.ok(result.liabilityId);
          const liability = await prisma.roadLiability.findUniqueOrThrow({
            where: { id: result.liabilityId! },
          });
          assert.equal(liability.amount, amount);
          stored.push(amount);
        }
      }

      assert.equal(sumFils([1250, 600, 400]), 2250);
      assert.equal(sumFils([630, 420, 1250]), 2300);
      const parking = await prisma.roadLiability.findFirstOrThrow({
        where: { vehicleId, type: "SALIK_PARKING" },
      });
      assert.equal(parking.amount, 1250);
      assert.equal(mapRoadLiabilityTypeToReconLineType(parking.type), "SALIK_PARKING");

      const listed = await app.inject({
        method: "GET",
        url: "/road-liabilities?type=salik_parking",
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assert.equal(listed.statusCode, 200, listed.body);
      const rows = listed.json().data as Array<{ type: string; amount: number }>;
      assert.ok(rows.some((row) => row.type === "salik_parking" && row.amount === 1250));
    });

    test("does not double-convert road fils at the Stripe boundary", () => {
      assert.equal(paymentStoredAmountToStripeMinorUnits("RENTAL", 100), 10000);
      assert.equal(paymentStoredAmountToStripeMinorUnits("ROAD_LIABILITY", 1250), 1250);
      assert.equal(paymentStoredAmountToStripeMinorUnits("ROAD_LIABILITY", 630), 630);
      assert.equal(paymentStoredAmountToStripeMinorUnits("RECONCILIATION", 2250), 2250);
      assert.equal(paymentStoredAmountToStripeMinorUnits("RECONCILIATION", 2300), 2300);
      assert.equal(paymentStoredAmountToStripeMinorUnits("POST_CLOSE_RECEIVABLE", 600), 600);
      assert.equal(paymentStoredAmountToStripeMinorUnits("POST_CLOSE_RECEIVABLE", 420), 420);
    });

    async function seedCustodyContract(status: "REVIEW" | "CLOSED" | "ACTIVE", collectionMode: "ELECTRONIC" | "CASH") {
      const vehicle = await prisma.vehicle.create({
        data: {
          companyId: await testCompanyId(prisma),
          vehicleName: `Fils ${status} ${collectionMode} ${Date.now()}`,
          plateNumber: `FP ${run} ${status.slice(0, 2)}${collectionMode.slice(0, 1)}${Math.floor(Math.random() * 90 + 10)}`,
          operationalStatus: "AVAILABLE",
        },
      });
      const contract = await prisma.contract.create({
        data: {
          companyId: await testCompanyId(prisma),
          contractNumber: `FILS-${run}-${status}-${collectionMode}-${Date.now()}`,
          status,
          vehicleId: vehicle.id,
          customerId,
          createdByUserId: adminUserId,
          priceType: "DAILY",
          rentalDays: 3,
          durationValue: 3,
          durationUnit: "DAY",
          agreedAmount: 1500,
          collectionMode,
          carOut: {
            create: {
              performedByUserId: adminUserId,
              occurredAt: new Date("2026-08-01T08:00:00.000Z"),
              mileageOut: 10,
              fuelOut: "F",
            },
          },
          carIn: {
            create: {
              occurredAt: new Date("2026-08-04T08:00:00.000Z"),
              mileageIn: 80,
              fuelIn: "1/2",
            },
          },
        },
      });
      return { ...contract, vehicleId: vehicle.id };
    }

    test("keeps 6.30 + 4.20 + 12.50 exact through reconciliation, invoices, and receivables", async () => {
      const { createRoadLiabilityService } = await import(
        "src/modules/road-liabilities/road-liability.service"
      );
      const service = createRoadLiabilityService(app);
      const review = await seedCustodyContract("REVIEW", "ELECTRONIC");
      const amounts = [
        { amount: 1250, type: "SALIK_PARKING" as const, ref: "P" },
        { amount: 630, type: "SALIK_TOLL" as const, ref: "T" },
        { amount: 420, type: "SALIK_TOLL" as const, ref: "U" },
      ];
      const liabilityIds: string[] = [];
      for (const [index, row] of amounts.entries()) {
        const ingested = await service.ingestRoadObservation({
          sourceKey: "SALIK",
          authoritative: true,
          externalEventId: `fils-recon-${run}-${row.ref}`,
          eventType: row.type,
          vehicleId: review.vehicleId,
          occurredAt: new Date(`2026-08-02T10:0${index}:00.000Z`),
          amount: row.amount,
          currency: "AED",
          externalReference: `FILS-RECON-${run}-${row.ref}`,
        });
        assert.ok(ingested.liabilityId);
        liabilityIds.push(ingested.liabilityId!);
        const confirm = await app.inject({
          method: "POST",
          url: `/road-liabilities/${ingested.liabilityId}/customer-charge/confirm`,
          headers: { authorization: `Bearer ${adminToken}` },
          payload: { customerChargeAmount: row.amount },
        });
        assert.equal(confirm.statusCode, 200, confirm.body);
      }

      const detail = await app.inject({
        method: "GET",
        url: `/contracts/${review.id}`,
        headers: { authorization: `Bearer ${adminToken}` },
      });
      assert.equal(detail.statusCode, 200, detail.body);
      assert.equal(detail.json().data.reconciliation.chargesTotal, 2300);
      assert.equal(sumFils([630, 420, 1250]), 2300);
      const parkingLine = detail.json().data.reconciliation.lines.find(
        (line: { type: string }) => line.type === "SALIK_PARKING",
      );
      assert.ok(parkingLine);
      assert.equal(parkingLine.amount, 1250);

      const zero = await service.ingestRoadObservation({
        sourceKey: "SALIK",
        authoritative: true,
        externalEventId: `fils-zero-${run}`,
        eventType: "SALIK_TOLL",
        vehicleId: review.vehicleId,
        occurredAt: new Date("2026-08-02T12:00:00.000Z"),
        amount: 0,
        currency: "AED",
        externalReference: `FILS-ZERO-${run}`,
      });
      assert.equal(zero.liabilityId, null);
      const zeroObservation = await prisma.roadLiabilityObservation.findUniqueOrThrow({
        where: { id: zero.observationId },
      });
      assert.equal(zeroObservation.amount, 0);
      assert.equal(zeroObservation.liabilityId, null);
      assert.equal(
        await prisma.domainOutboxEvent.count({
          where: {
            eventType: { in: ["road_liability.received", "road_liability.chargeable"] },
            aggregateId: zero.observationId,
          },
        }),
        0,
      );
      assert.equal(
        await prisma.roadLiabilityCustomerCharge.count({
          where: { contractId: review.id, customerChargeAmount: 0 },
        }),
        0,
      );
      assert.equal(
        await prisma.contractReconciliationLine.count({
          where: { reconciliation: { contractId: review.id }, amount: 0 },
        }),
        0,
      );

      const closed = await seedCustodyContract("CLOSED", "CASH");
      const late = await service.ingestRoadObservation({
        sourceKey: "SALIK",
        authoritative: true,
        externalEventId: `fils-late-${run}`,
        eventType: "SALIK_TOLL",
        vehicleId: closed.vehicleId,
        occurredAt: new Date("2026-08-02T13:00:00.000Z"),
        amount: 275,
        currency: "AED",
        externalReference: `FILS-LATE-${run}`,
      });
      assert.ok(late.liabilityId);
      const lateConfirm = await app.inject({
        method: "POST",
        url: `/road-liabilities/${late.liabilityId}/customer-charge/confirm`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { customerChargeAmount: 275 },
      });
      assert.equal(lateConfirm.statusCode, 200, lateConfirm.body);
      const receivable = await prisma.contractPostCloseReceivable.findFirstOrThrow({
        where: { contractId: closed.id },
      });
      assert.equal(receivable.amount, 275);

      const cashContract = await seedCustodyContract("ACTIVE", "CASH");
      const cashLiability = await service.ingestRoadObservation({
        sourceKey: "SALIK",
        authoritative: true,
        externalEventId: `fils-cash-${run}`,
        eventType: "SALIK_TOLL",
        vehicleId: cashContract.vehicleId,
        occurredAt: new Date("2026-08-02T14:00:00.000Z"),
        amount: 630,
        currency: "AED",
        externalReference: `FILS-CASH-${run}`,
      });
      await prisma.roadLiabilityCustomerCharge.create({
        data: {
          roadLiabilityId: cashLiability.liabilityId!,
          contractId: cashContract.id,
          destinationType: "DIRECT_COLLECTION",
          officialAmountSnapshot: 630,
          customerChargeAmount: 630,
          adjustmentAmount: 0,
          confirmedAt: new Date(),
          confirmedByUserId: adminUserId,
          operationalState: "COLLECTIBLE",
        },
      });
      const cashCollect = await app.inject({
        method: "POST",
        url: `/road-liabilities/${cashLiability.liabilityId}/collection/cash/confirm`,
        headers: {
          authorization: `Bearer ${adminToken}`,
          "idempotency-key": `fils-cash-${run}`,
        },
      });
      assert.equal(cashCollect.statusCode, 200, cashCollect.body);
      const cashPayment = await prisma.contractPayment.findFirstOrThrow({
        where: { contractId: cashContract.id, purpose: "ROAD_LIABILITY", status: "CONFIRMED" },
      });
      assert.equal(cashPayment.amount, 630);
      assert.equal(cashPayment.method, "CASH");
      const cashLedger = await prisma.financialLedgerEntry.findFirstOrThrow({
        where: { contractPaymentId: cashPayment.id },
      });
      assert.equal(cashLedger.amount, 630);

      const invoice = await prisma.invoice.findFirst({
        where: { contractId: cashContract.id, isCurrent: true },
      });
      if (invoice) {
        assert.equal(Number.isInteger(invoice.totalAmount), true);
        const listed = await app.inject({
          method: "GET",
          url: `/invoices/${invoice.id}`,
          headers: { authorization: `Bearer ${adminToken}` },
        });
        if (listed.statusCode === 200) {
          assert.equal(listed.json().data.totalAmount, invoice.totalAmount);
          assert.equal(Number.isInteger(listed.json().data.totalAmount), true);
        }
      }

      const returnedVehicle = await prisma.vehicle.create({
        data: {
          companyId: await testCompanyId(prisma),
          vehicleName: `Fils Manual ${run}`,
          plateNumber: `FM ${run}`,
          operationalStatus: "AVAILABLE",
        },
      });
      const carInAt = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const returned = await prisma.contract.create({
        data: {
          companyId: await testCompanyId(prisma),
          contractNumber: `FILS-MAN-${run}`,
          status: "REVIEW",
          vehicleId: returnedVehicle.id,
          customerId,
          createdByUserId: adminUserId,
          priceType: "DAILY",
          rentalDays: 3,
          durationValue: 3,
          durationUnit: "DAY",
          agreedAmount: 1500,
          collectionMode: "CASH",
          carOut: {
            create: {
              performedByUserId: adminUserId,
              occurredAt: new Date(carInAt.getTime() - 3 * 24 * 60 * 60 * 1000),
              mileageOut: 10,
              fuelOut: "F",
            },
          },
          carIn: {
            create: {
              occurredAt: carInAt,
              mileageIn: 80,
              fuelIn: "1/2",
            },
          },
        },
      });
      await prisma.contractPayment.create({
        data: {
          contractId: returned.id,
          purpose: "RENTAL",
          targetId: returned.id,
          amount: 1500,
          currency: "AED",
          method: "CASH",
          status: "CONFIRMED",
          confirmedAt: new Date(),
        },
      });
      const manual = await app.inject({
        method: "POST",
        url: `/road-liabilities/returned-contracts/${returned.id}/manual-charge`,
        headers: {
          authorization: `Bearer ${adminToken}`,
          "idempotency-key": `fils-manual-${run}`,
        },
        payload: {
          chargeCategory: "SALIK",
          amountAed: 4,
          referenceNumber: `FILS-MAN-${run}`,
        },
      });
      assert.ok(manual.statusCode === 200 || manual.statusCode === 422, manual.body);
      const manualLiability = await prisma.roadLiability.findFirstOrThrow({
        where: { attributedContractId: returned.id, authoritativeSourceKey: "STAFF_MANUAL" },
      });
      assert.equal(manualLiability.amount, 400);

      const adjusted = await service.ingestRoadObservation({
        sourceKey: "SALIK",
        authoritative: true,
        externalEventId: `fils-adj-${run}`,
        eventType: "SALIK_TOLL",
        vehicleId: review.vehicleId,
        occurredAt: new Date("2026-08-02T15:00:00.000Z"),
        amount: 400,
        currency: "AED",
        externalReference: `FILS-ADJ-${run}`,
      });
      const adjustConfirm = await app.inject({
        method: "POST",
        url: `/road-liabilities/${adjusted.liabilityId}/customer-charge/confirm`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { customerChargeAmount: 450, adjustmentReason: "Administration fee" },
      });
      assert.equal(adjustConfirm.statusCode, 200, adjustConfirm.body);
      const adjustedCharge = await prisma.roadLiabilityCustomerCharge.findUniqueOrThrow({
        where: { roadLiabilityId: adjusted.liabilityId! },
      });
      assert.equal(adjustedCharge.officialAmountSnapshot, 400);
      assert.equal(adjustedCharge.customerChargeAmount, 450);
      assert.equal(adjustedCharge.adjustmentAmount, 50);
    });
  });
}
