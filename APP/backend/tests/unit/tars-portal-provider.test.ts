import { describe, test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { PrismaClient } from "@prisma/client";
import { PortalTarsProvider } from "src/modules/integrations/tars/providers/tars-portal.provider";
import {
  resetPortalActiveCacheForTests,
  refreshPortalActiveCache,
} from "src/modules/integrations/tars-portal/portal-active.cache";
import {
  setTarsProviderPrismaClient,
  createTarsProvider,
  setTarsProviderForTests,
} from "src/modules/integrations/tars/tars.provider";
import { companyId as resolveCompanyId } from "tests/helpers/operating-company";

const RUN =
  process.env.RUN_INTEGRATION === "true" && Boolean(process.env.TEST_DATABASE_URL);

if (!RUN) {
  test("portal provider skipped (RUN_INTEGRATION + TEST_DATABASE_URL)", { skip: true });
} else {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;

  describe("portal TARS provider", () => {
    let prisma: PrismaClient;
    let uniqueCompanyId = 0;

    before(async () => {
      const { buildApp } = await import("src/app");
      const app = await buildApp();
      prisma = app.prisma;
      setTarsProviderPrismaClient(prisma);
      uniqueCompanyId = await resolveCompanyId(prisma, "UNIQUE");
      process.env.TARS_PORTAL_ENABLED = "true";
      resetPortalActiveCacheForTests();
      await refreshPortalActiveCache(prisma);
      await prisma.tarsPortalAccount.upsert({
        where: { companyId_portal: { companyId: uniqueCompanyId, portal: "TARS" } },
        update: { enabled: true },
        create: { companyId: uniqueCompanyId, portal: "TARS", enabled: true },
      });
      await refreshPortalActiveCache(prisma);
    });

    after(async () => {
      setTarsProviderForTests(undefined);
      resetPortalActiveCacheForTests();
      process.env.TARS_PORTAL_ENABLED = "false";
      await prisma.$disconnect();
    });

    test("enqueues official ops with dedupe and maps async status", async () => {
      const provider = new PortalTarsProvider("UNIQUE", prisma);
      const contractId = `c-${Date.now()}`;
      const accepted = await provider.createRental({
        company: { companyId: uniqueCompanyId, companyCode: "UNIQUE" },
        contract: {
          contractId,
          contractNumber: "DE-T",
          status: "AWAITING",
          termsVersion: "v1",
        },
        customer: {
          customerId: 0,
          name: "",
          type: "INDIVIDUAL",
          mobile: null,
          email: null,
          nationality: null,
          identityNumber: null,
          passportNumber: null,
          address: null,
        },
        vehicle: {
          vehicleId: 9,
          displayName: "Test",
          plateNumber: "A 1",
          vin: null,
          modelName: null,
          modelYear: 2024,
          color: "White",
          externalVehicleDid: null,
        },
        rental: {
          priceType: "DAILY",
          rentalDays: 1,
          agreedAmount: 100,
          currency: "AED",
          depositAmount: null,
          startAt: new Date(),
          endAt: new Date(),
        },
        license: { number: "", expiryDate: null },
      });
      assert.equal(accepted.accepted, true);
      assert.ok(accepted.providerRequestId);

      const pending = await provider.getAsyncRequestStatus(accepted.providerRequestId!);
      assert.equal(pending.status, "PENDING");

      await prisma.tarsPortalJob.update({
        where: { id: accepted.providerRequestId! },
        data: { status: "WAITING_INPUT", stage: "OPEN" },
      });
      const waiting = await provider.getAsyncRequestStatus(accepted.providerRequestId!);
      assert.equal(waiting.status, "PENDING");
      assert.equal(waiting.waitingFor, "OPEN");

      const dupe = await provider.createRental({
        company: { companyId: uniqueCompanyId, companyCode: "UNIQUE" },
        contract: {
          contractId,
          contractNumber: "DE-T",
          status: "AWAITING",
          termsVersion: "v1",
        },
        customer: {
          customerId: 0,
          name: "",
          type: "INDIVIDUAL",
          mobile: null,
          email: null,
          nationality: null,
          identityNumber: null,
          passportNumber: null,
          address: null,
        },
        vehicle: {
          vehicleId: 9,
          displayName: "Test",
          plateNumber: "A 1",
          vin: null,
          modelName: null,
          modelYear: 2024,
          color: "White",
          externalVehicleDid: null,
        },
        rental: {
          priceType: "DAILY",
          rentalDays: 1,
          agreedAmount: 100,
          currency: "AED",
          depositAmount: null,
          startAt: new Date(),
          endAt: new Date(),
        },
        license: { number: "", expiryDate: null },
      });
      assert.equal(dupe.providerRequestId, accepted.providerRequestId);

      await prisma.tarsPortalJob.update({
        where: { id: accepted.providerRequestId! },
        data: {
          status: "SUCCEEDED",
          result: { externalRentalDid: "did-9", externalReference: "ref-9" },
        },
      });
      const done = await provider.getAsyncRequestStatus(accepted.providerRequestId!);
      assert.equal(done.status, "SUCCEEDED");
      assert.equal(done.externalRentalDid, "did-9");

      await prisma.tarsPortalJob.delete({ where: { id: accepted.providerRequestId! } });
    });

    test("createTarsProvider resolves portal when cache is fresh", async () => {
      setTarsProviderForTests(undefined);
      await refreshPortalActiveCache(prisma);
      const p = createTarsProvider("UNIQUE");
      assert.equal(p.name, "portal");
      assert.equal(p.configured, true);
    });
  });
}