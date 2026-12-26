import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "@prisma/client";
import { companyId as testCompanyId } from "tests/helpers/operating-company";

const RUN =
  process.env.RUN_INTEGRATION === "true" && Boolean(process.env.TEST_DATABASE_URL);

if (!RUN) {
  test("salik financial UI integration skipped", { skip: true });
} else {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;

  describe("salik financial UI contracts", { concurrency: false }, () => {
    let app: FastifyInstance;
    let prisma: PrismaClient;
    const run = Date.now().toString(36).toUpperCase();
    const admin = { email: `sui-admin-${run}@example.test`, password: "sui-admin-pass-123" };
    const reader = { email: `sui-reader-${run}@example.test`, password: "sui-reader-pass-123" };
    const stranger = { email: `sui-stranger-${run}@example.test`, password: "sui-stranger-pass-123" };
    let adminToken = "";
    let readerToken = "";
    let strangerToken = "";
    let adminUserId = 0;
    let eliteId = 0;
    let uniqueId = 0;
    let eliteVehicleId = 0;
    let uniqueVehicleId = 0;
    let customerId = 0;
    let eliteContractId = "";
    let uniqueContractId = "";
    let tollId = "";
    let parkingId = "";
    let violationId = "";
    let uniqueTollId = "";

    async function seedUser(email: string, password: string, roleKey: string, perms: string[]) {
      const { hashPassword } = await import("src/lib/security/password");
      const { normalizeEmail } = await import("src/lib/security/normalize");
      const canonicalEmail = normalizeEmail(email);
      const role = await prisma.role.upsert({
        where: { key: roleKey },
        update: {},
        create: { key: roleKey, name: roleKey },
      });
      for (const key of perms) {
        const perm = await prisma.permission.upsert({
          where: { key },
          update: {},
          create: { key, category: key.split(".")[0] ?? "violations", description: key },
        });
        await prisma.rolePermission.upsert({
          where: { roleId_permissionId: { roleId: role.id, permissionId: perm.id } },
          update: {},
          create: { roleId: role.id, permissionId: perm.id },
        });
      }
      const passwordHash = await hashPassword(password);
      await prisma.user.upsert({
        where: { email: canonicalEmail },
        update: { status: "ACTIVE", passwordHash },
        create: { email: canonicalEmail, name: roleKey, status: "ACTIVE", passwordHash },
      });
      const user = await prisma.user.findUniqueOrThrow({ where: { email: canonicalEmail } });
      await prisma.userRole.upsert({
        where: { userId_roleId: { userId: user.id, roleId: role.id } },
        update: {},
        create: { userId: user.id, roleId: role.id },
      });
      return user.id;
    }

    async function login(creds: { email: string; password: string }) {
      const res = await app.inject({ method: "POST", url: "/auth/login", payload: creds });
      assert.equal(res.statusCode, 200, res.body);
      return res.json().data.accessToken as string;
    }

    const auth = (token: string) => ({ authorization: `Bearer ${token}` });

    before(async () => {
      const { env } = await import("src/config/env");
      if (!/haidara_test(?:\?|$)/.test(env.DATABASE_URL)) {
        throw new Error("salik financial UI tests refuse to run unless DATABASE_URL is haidara_test");
      }
      const { buildApp } = await import("src/app");
      app = await buildApp();
      prisma = app.prisma;
      eliteId = await testCompanyId(prisma, "ELITE");
      uniqueId = await testCompanyId(prisma, "UNIQUE");
      adminUserId = await seedUser(admin.email, admin.password, `sui_admin_${run}`, [
        "vehicles.read",
        "vehicles.manage",
        "contracts.read",
        "violations.read",
        "violations.charge",
      ]);
      await seedUser(reader.email, reader.password, `sui_reader_${run}`, ["violations.read"]);
      await seedUser(stranger.email, stranger.password, `sui_stranger_${run}`, ["vehicles.read"]);
      adminToken = await login(admin);
      readerToken = await login(reader);
      strangerToken = await login(stranger);

      const eliteVehicle = await app.inject({
        method: "POST",
        url: "/vehicles",
        headers: auth(adminToken),
        payload: {
          companyId: eliteId,
          vehicleName: `SUI Elite ${run}`,
          plateNumber: `SE ${run}`,
          dailyRate: 400,
        },
      });
      assert.equal(eliteVehicle.statusCode, 201, eliteVehicle.body);
      eliteVehicleId = eliteVehicle.json().data.id as number;
      const uniqueVehicle = await app.inject({
        method: "POST",
        url: "/vehicles",
        headers: auth(adminToken),
        payload: {
          companyId: uniqueId,
          vehicleName: `SUI Unique ${run}`,
          plateNumber: `SU ${run}`,
          dailyRate: 400,
        },
      });
      assert.equal(uniqueVehicle.statusCode, 201, uniqueVehicle.body);
      uniqueVehicleId = uniqueVehicle.json().data.id as number;
      customerId = (await prisma.customer.create({ data: { name: `SUI Customer ${run}` } })).id;

      const eliteContract = await prisma.contract.create({
        data: {
          companyId: eliteId,
          contractNumber: `SUI-E-${run}`,
          status: "ACTIVE",
          vehicleId: eliteVehicleId,
          customerId,
          createdByUserId: adminUserId,
          priceType: "DAILY",
          rentalDays: 2,
          durationValue: 2,
          durationUnit: "DAY",
          agreedAmount: 800,
          collectionMode: "ELECTRONIC",
        },
      });
      eliteContractId = eliteContract.id;
      const uniqueContract = await prisma.contract.create({
        data: {
          companyId: uniqueId,
          contractNumber: `SUI-U-${run}`,
          status: "ACTIVE",
          vehicleId: uniqueVehicleId,
          customerId,
          createdByUserId: adminUserId,
          priceType: "DAILY",
          rentalDays: 2,
          durationValue: 2,
          durationUnit: "DAY",
          agreedAmount: 800,
          collectionMode: "CASH",
        },
      });
      uniqueContractId = uniqueContract.id;

      const toll = await prisma.roadLiability.create({
        data: {
          type: "SALIK_TOLL",
          vehicleId: eliteVehicleId,
          occurredAt: new Date("2026-12-20T08:00:00.000Z"),
          amount: 600,
          currency: "AED",
          authoritativeSourceKey: "SALIK",
          authoritativeExternalReference: `TOLL-${run}`,
          confirmationStatus: "CONFIRMED",
          attributionStatus: "MATCHED",
          collectionStatus: "OPEN",
          attributedContractId: eliteContractId,
          confirmedAt: new Date(),
        },
      });
      tollId = toll.id;
      await prisma.roadLiabilityCustomerCharge.create({
        data: {
          roadLiabilityId: toll.id,
          contractId: eliteContractId,
          destinationType: "DIRECT_COLLECTION",
          officialAmountSnapshot: 600,
          customerChargeAmount: 800,
          adjustmentAmount: 200,
          adjustmentReason: "Manual review increase",
          confirmedByUserId: adminUserId,
          confirmedAt: new Date(),
        },
      });
      parkingId = (
        await prisma.roadLiability.create({
          data: {
            type: "SALIK_PARKING",
            vehicleId: eliteVehicleId,
            occurredAt: new Date("2026-12-20T09:00:00.000Z"),
            amount: 1250,
            currency: "AED",
            authoritativeSourceKey: "SALIK",
            authoritativeExternalReference: `PARK-${run}`,
            confirmationStatus: "CONFIRMED",
            attributionStatus: "MATCHED",
            collectionStatus: "OPEN",
            attributedContractId: eliteContractId,
            confirmedAt: new Date(),
          },
        })
      ).id;
      violationId = (
        await prisma.roadLiability.create({
          data: {
            type: "RTA_VIOLATION",
            vehicleId: eliteVehicleId,
            occurredAt: new Date("2026-12-20T10:00:00.000Z"),
            amount: 400,
            currency: "AED",
            authoritativeSourceKey: "RTA",
            authoritativeExternalReference: `RTA-${run}`,
            confirmationStatus: "CONFIRMED",
            attributionStatus: "MATCHED",
            collectionStatus: "SETTLED",
            attributedContractId: eliteContractId,
            confirmedAt: new Date(),
          },
        })
      ).id;
      uniqueTollId = (
        await prisma.roadLiability.create({
          data: {
            type: "SALIK_TOLL",
            vehicleId: uniqueVehicleId,
            occurredAt: new Date("2026-12-20T11:00:00.000Z"),
            amount: 420,
            currency: "AED",
            authoritativeSourceKey: "SALIK",
            authoritativeExternalReference: `UQ-${run}`,
            confirmationStatus: "CONFIRMED",
            attributionStatus: "MATCHED",
            collectionStatus: "OPEN",
            attributedContractId: uniqueContractId,
            confirmedAt: new Date(),
          },
        })
      ).id;

      const account = await prisma.tarsPortalAccount.create({
        data: { companyId: eliteId, portal: "SALIK", enabled: false, dryRun: true },
      });
      await prisma.salikCanonicalEvent.create({
        data: {
          companyId: eliteId,
          accountId: account.id,
          kind: "TOLL",
          officialRef: `EX-${run}`,
          identityKey: `${eliteId}|${account.id}|TOLL|EX-${run}`,
          occurredAt: new Date("2026-12-20T12:00:00.000Z"),
          amountFils: 600,
          plateNumberNormalized: `SE${run}`,
          attributionStatus: "AMBIGUOUS",
          eligibility: "REVIEW",
          lastFeed: "TRIPS",
          attachStatus: "BLOCKED",
          exceptions: {
            create: {
              companyId: eliteId,
              accountId: account.id,
              reason: "CUSTODY_AMBIGUOUS",
              feed: "TRIPS",
              officialRef: `EX-${run}`,
            },
          },
        },
      });
    });

    after(async () => {
      await app.close();
    });

    test("summary outstanding amounts use customer charge and stay company scoped", async () => {
      const elite = await app.inject({
        method: "GET",
        url: `/road-liabilities/summary?companyId=${eliteId}`,
        headers: auth(adminToken),
      });
      assert.equal(elite.statusCode, 200, elite.body);
      const summary = elite.json().data;
      assert.equal(summary.outstandingSalikTollAmount, 800);
      assert.equal(summary.outstandingParkingAmount, 1250);
      assert.equal(summary.outstandingViolationAmount, 0);
      assert.equal(summary.confirmedOpenAmount, 2050);
      assert.ok(summary.unresolvedExceptionCount >= 1);

      const unique = await app.inject({
        method: "GET",
        url: `/road-liabilities/summary?companyId=${uniqueId}`,
        headers: auth(adminToken),
      });
      assert.equal(unique.json().data.outstandingSalikTollAmount, 420);
      assert.equal(unique.json().data.outstandingParkingAmount, 0);
    });

    test("parking summary scopes outstanding KPIs to the active kind", async () => {
      const parking = await app.inject({
        method: "GET",
        url: `/road-liabilities/summary?companyId=${eliteId}&kind=parking`,
        headers: auth(adminToken),
      });
      assert.equal(parking.statusCode, 200, parking.body);
      const summary = parking.json().data;
      assert.equal(summary.outstandingSalikTollAmount, 0);
      assert.equal(summary.outstandingParkingAmount, 1250);
      assert.equal(summary.confirmedOpenAmount, 1250);
    });

    test("empty search keeps summary outstanding at zero", async () => {
      const summary = await app.inject({
        method: "GET",
        url: `/road-liabilities/summary?companyId=${eliteId}&search=NO-SUCH-${run}`,
        headers: auth(adminToken),
      });
      assert.equal(summary.statusCode, 200, summary.body);
      assert.equal(summary.json().data.confirmedOpenAmount, 0);
      assert.equal(summary.json().data.outstandingSalikTollAmount, 0);
      const list = await app.inject({
        method: "GET",
        url: `/road-liabilities?companyId=${eliteId}&search=NO-SUCH-${run}&page=1&pageSize=20`,
        headers: auth(adminToken),
      });
      assert.equal(list.json().data.length, 0);
    });

    test("official zero stays out of financial queues and outstanding counts", async () => {
      const zero = await prisma.roadLiability.create({
        data: {
          type: "SALIK_TOLL",
          vehicleId: eliteVehicleId,
          occurredAt: new Date("2026-12-20T07:00:00.000Z"),
          amount: 0,
          currency: "AED",
          authoritativeSourceKey: "SALIK",
          authoritativeExternalReference: `ZERO-${run}`,
          confirmationStatus: "CONFIRMED",
          attributionStatus: "MATCHED",
          collectionStatus: "NOT_READY",
          attributedContractId: eliteContractId,
          confirmedAt: new Date(),
        },
      });
      const list = await app.inject({
        method: "GET",
        url: `/road-liabilities?companyId=${eliteId}&search=ZERO-${run}&page=1&pageSize=20`,
        headers: auth(adminToken),
      });
      assert.equal(list.json().data.length, 0);
      const summary = await app.inject({
        method: "GET",
        url: `/road-liabilities/summary?companyId=${eliteId}&search=ZERO-${run}`,
        headers: auth(adminToken),
      });
      assert.equal(summary.json().data.confirmedOpenAmount, 0);
      assert.equal(summary.json().data.total, 0);
      await prisma.roadLiability.delete({ where: { id: zero.id } });
    });

    test("kind filter and search stay server-side", async () => {
      const parking = await app.inject({
        method: "GET",
        url: `/road-liabilities?companyId=${eliteId}&kind=parking&page=1&pageSize=20`,
        headers: auth(adminToken),
      });
      assert.equal(parking.statusCode, 200, parking.body);
      const rows = parking.json().data as Array<{ id: string; type: string }>;
      assert.equal(rows.length, 1);
      assert.equal(rows[0]?.id, parkingId);
      assert.equal(rows[0]?.type, "salik_parking");

      const search = await app.inject({
        method: "GET",
        url: `/road-liabilities?search=TOLL-${run}&page=1&pageSize=20`,
        headers: auth(adminToken),
      });
      assert.equal(search.json().data.length, 1);
      assert.equal(search.json().data[0].id, tollId);
    });

    test("detail distinguishes official, customer, and office wallet amounts", async () => {
      const res = await app.inject({
        method: "GET",
        url: `/road-liabilities/${tollId}`,
        headers: auth(adminToken),
      });
      assert.equal(res.statusCode, 200, res.body);
      const detail = res.json().data;
      assert.equal(detail.officialAmount, 600);
      assert.equal(detail.customerChargeAmount, 800);
      assert.equal(detail.amount, 600);
    });

    test("contract finance totals do not double-count settled items", async () => {
      const res = await app.inject({
        method: "GET",
        url: `/contracts/${eliteContractId}`,
        headers: auth(adminToken),
      });
      assert.equal(res.statusCode, 200, res.body);
      const finance = res.json().data.roadLiabilityFinance;
      assert.equal(finance.outstandingTollAmount, 800);
      assert.equal(finance.outstandingParkingAmount, 1250);
      assert.equal(finance.outstandingViolationAmount, 0);
      assert.equal(finance.outstandingTotal, 2050);
      assert.ok(finance.items.some((item: { id: string }) => item.id === violationId));
      assert.ok(finance.items.some((item: { id: string }) => item.id === parkingId));
      assert.ok(finance.items.every((item: { id: string }) => item.id !== uniqueTollId));

      const unique = await app.inject({
        method: "GET",
        url: `/contracts/${uniqueContractId}`,
        headers: auth(adminToken),
      });
      assert.equal(unique.statusCode, 200, unique.body);
      const uniqueFinance = unique.json().data.roadLiabilityFinance;
      assert.equal(uniqueFinance.outstandingTotal, 420);
      assert.ok(uniqueFinance.items.every((item: { id: string }) => item.id === uniqueTollId));
    });

    test("exception queue is readable and retry requires charge permission", async () => {
      const list = await app.inject({
        method: "GET",
        url: `/road-liabilities/exceptions?companyId=${eliteId}&page=1&pageSize=20`,
        headers: auth(readerToken),
      });
      assert.equal(list.statusCode, 200, list.body);
      const item = (list.json().data as Array<{ officialRef: string; reason: string; retryable: boolean }>).find(
        (row) => row.officialRef === `EX-${run}`,
      );
      assert.ok(item);
      assert.equal(item?.reason, "CUSTODY_AMBIGUOUS");
      assert.equal(item?.retryable, false);

      const denied = await app.inject({
        method: "POST",
        url: `/road-liabilities/exceptions/${list.json().data[0].id}/retry`,
        headers: auth(readerToken),
      });
      assert.equal(denied.statusCode, 403);

      const stranger = await app.inject({
        method: "GET",
        url: "/road-liabilities/exceptions?page=1&pageSize=20",
        headers: auth(strangerToken),
      });
      assert.equal(stranger.statusCode, 403);
    });

    test("unique company liability is hidden from elite company filter", async () => {
      const res = await app.inject({
        method: "GET",
        url: `/road-liabilities?companyId=${eliteId}&search=UQ-${run}&page=1&pageSize=20`,
        headers: auth(adminToken),
      });
      assert.equal(res.json().data.length, 0);
      const unique = await app.inject({
        method: "GET",
        url: `/road-liabilities/${uniqueTollId}`,
        headers: auth(adminToken),
      });
      assert.equal(unique.statusCode, 200, unique.body);
    });
  });
}
