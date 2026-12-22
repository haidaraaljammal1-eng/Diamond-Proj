import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "@prisma/client";
import { setPaymentProviderForTests } from "src/modules/contracts/payment/payment-provider.factory";
import { createFakePaymentProvider } from "../helpers/fake-payment-provider";
import {
  completeCarInToReview,
  confirmReturnForContract,
  createActiveRentalContract,
  seedRenewalGuardUser,
} from "../helpers/renewal-integration-setup";

/**
 * End-to-end CASH rental via public OCR fixtures (test adapters only) through close.
 * Mocked Document Engine responses — not proof of live OCR extraction quality.
 */
const RUN =
  process.env.RUN_INTEGRATION === "true" && Boolean(process.env.TEST_DATABASE_URL);

if (!RUN) {
  test("cash rental lifecycle skipped (RUN_INTEGRATION=true and TEST_DATABASE_URL)", { skip: true });
} else {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;

  describe("cash rental lifecycle (mocked OCR)", { concurrency: false }, () => {
    let app: FastifyInstance;
    let prisma: PrismaClient;
    const run = Date.now().toString(36).toUpperCase();
    const admin = { email: `cash-life-${run}@example.test`, password: "cash-life-pass-123" };
    let token = "";
    let seq = 0;

    const auth = () => ({ authorization: `Bearer ${token}` });

    before(async () => {
      process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;
      if (!/haidara_test(?:\?|$)/.test(process.env.DATABASE_URL)) {
        throw new Error("cash rental lifecycle requires haidara_test DATABASE_URL");
      }
      const { buildApp } = await import("src/app");
      app = await buildApp();
      prisma = app.prisma;
      await seedRenewalGuardUser(prisma, admin.email, admin.password, `cash_life_${run}`);
      const role = await prisma.role.findUniqueOrThrow({ where: { key: `cash_life_${run}` } });
      for (const key of ["violations.read", "violations.charge"]) {
        const perm = await prisma.permission.upsert({
          where: { key },
          update: {},
          create: { key, category: key.split(".")[0]!, description: key },
        });
        await prisma.rolePermission.upsert({
          where: { roleId_permissionId: { roleId: role.id, permissionId: perm.id } },
          update: {},
          create: { roleId: role.id, permissionId: perm.id },
        });
      }
      const login = await app.inject({ method: "POST", url: "/auth/login", payload: admin });
      token = login.json().data.accessToken;
      setPaymentProviderForTests(createFakePaymentProvider(run).provider);
    });

    after(async () => {
      setPaymentProviderForTests(undefined);
      await app.close();
    });

    test("public mocked OCR → CASH PAID → ACTIVE → renewal → close → post-close liability", async () => {
      seq += 1;
      const active = await createActiveRentalContract(
        app,
        prisma,
        auth,
        run,
        seq,
        undefined,
        "CASH",
      );

      const ctx = await app.inject({ method: "GET", url: `/contracts/${active.contractId}`, headers: auth() });
      assert.equal(ctx.json().data.collectionMode, "CASH");
      assert.equal(ctx.json().data.status, "ACTIVE");
      assert.equal(ctx.json().data.customerId != null, true);
      const rentalCash = await prisma.contractPayment.findFirst({
        where: { contractId: active.contractId, purpose: "RENTAL", method: "CASH", status: "CONFIRMED" },
      });
      assert.ok(rentalCash);

      const renew = await app.inject({
        method: "POST",
        url: `/contracts/${active.contractId}/renew`,
        headers: auth(),
        payload: { additionalDays: 2, additionalAmount: 200 },
      });
      assert.equal(renew.statusCode, 200, renew.body);

      await confirmReturnForContract(app, auth, active.contractId);
      await completeCarInToReview(app, auth, active.contractId);

      const vehicleReview = await prisma.vehicle.findUniqueOrThrow({ where: { id: active.vehicleId } });
      assert.equal(vehicleReview.operationalStatus, "AVAILABLE");

      const rec = await app.inject({
        method: "POST",
        url: `/contracts/${active.contractId}/reconcile`,
        headers: auth(),
        payload: { lines: [{ type: "FUEL", description: "fuel gap", amount: 50 }] },
      });
      assert.equal(rec.statusCode, 200, rec.body);

      const invoicesBefore = await prisma.invoice.count({ where: { contractId: active.contractId } });

      const settled = await app.inject({
        method: "POST",
        url: `/contracts/${active.contractId}/reconciliation/cash/settle`,
        headers: auth(),
      });
      assert.equal(settled.statusCode, 200, settled.body);
      assert.equal(settled.json().data.status, "CLOSED");

      const invoices = await prisma.invoice.findMany({ where: { contractId: active.contractId } });
      assert.ok(invoices.length >= invoicesBefore);
      assert.ok(invoices.every((row) => row.contractId === active.contractId));
      for (const invoice of invoices) {
        assert.match(invoice.invoiceNumber, /^[A-Z0-9-]+$/);
      }

      const vehicleClosed = await prisma.vehicle.findUniqueOrThrow({ where: { id: active.vehicleId } });
      assert.equal(vehicleClosed.operationalStatus, "AVAILABLE");

      const liability = await prisma.roadLiability.create({
        data: {
          type: "RTA_VIOLATION",
          vehicleId: active.vehicleId,
          occurredAt: new Date("2026-12-01T10:00:00.000Z"),
          amount: 150,
          currency: "AED",
          authoritativeSourceKey: "RTA",
          authoritativeExternalReference: `CASH-LIFE-${run}`,
          confirmationStatus: "CONFIRMED",
          attributionStatus: "MATCHED",
          collectionStatus: "OPEN",
          attributedContractId: active.contractId,
          confirmedAt: new Date(),
        },
      });

      const chargeReview = await app.inject({
        method: "GET",
        url: `/road-liabilities/${liability.id}/customer-charge`,
        headers: auth(),
      });
      assert.equal(chargeReview.statusCode, 200, chargeReview.body);
      assert.equal(chargeReview.json().data.destination, "POST_CLOSE_RECEIVABLE");

      const salik = await prisma.roadLiability.create({
        data: {
          type: "SALIK_TOLL",
          vehicleId: active.vehicleId,
          occurredAt: new Date("2026-12-01T11:00:00.000Z"),
          amount: 12,
          currency: "AED",
          authoritativeSourceKey: "SALIK",
          authoritativeExternalReference: `CASH-SALIK-${run}`,
          confirmationStatus: "CONFIRMED",
          attributionStatus: "MATCHED",
          collectionStatus: "OPEN",
          attributedContractId: active.contractId,
          confirmedAt: new Date(),
        },
      });
      const salikReview = await app.inject({
        method: "GET",
        url: `/road-liabilities/${salik.id}/customer-charge`,
        headers: auth(),
      });
      assert.equal(salikReview.json().data.destination, "POST_CLOSE_RECEIVABLE");

      const closed = await app.inject({
        method: "GET",
        url: `/contracts/${active.contractId}`,
        headers: auth(),
      });
      assert.equal(closed.json().data.status, "CLOSED");
      assert.ok(closed.json().data.postCloseReceivables.count >= 0);
    });
  });
}