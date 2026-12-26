import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "@prisma/client";
import { companyId as testCompanyId } from "tests/helpers/operating-company";
import { ingestVerifiedSalikSnapshot } from "src/modules/integrations/tars-portal/salik/financial-ingest";
import { attachEligibleSalikEvents } from "src/modules/integrations/tars-portal/salik/financial-attach";
import { attachPendingRoadLiabilitiesForReconciliationInTx } from "src/modules/road-liabilities/road-liability-reconciliation-auto-attach";
import { withTransaction } from "src/lib/db/transaction";
import { sumFils } from "src/modules/money/fils";
import { createRoadLiabilityOutboxConsumer } from "src/modules/road-liabilities/road-liability-outbox-consumer";
import { setNotificationProviderForTests } from "src/modules/notification-delivery/notification.provider";
import { computeTotalsBreakdown } from "src/modules/contracts/contracts-reconciliation";

const RUN =
  process.env.RUN_INTEGRATION === "true" && Boolean(process.env.TEST_DATABASE_URL);

if (!RUN) {
  test("salik financial attach skipped", { skip: true });
} else {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;
  process.env.SALIK_FINANCIAL_INGEST_ENABLED = "true";
  process.env.SALIK_FINANCIAL_ATTACH_ENABLED = "true";

  describe("salik financial attach", { concurrency: false }, () => {
    let app: FastifyInstance;
    let prisma: PrismaClient;
    const run = String(Date.now()).slice(-6);
    let eliteId = 0;
    let uniqueId = 0;
    let eliteAccountId = "";
    let adminUserId = 0;
    let strangerUserId = 0;
    let adminToken = "";
    let strangerToken = "";
    let customerId = 0;
    const checked = () => new Date().toISOString();
    const pushSends: string[] = [];

    async function ingest(partial: {
      accountId?: string;
      companyId?: number;
      grantAccount?: string;
      bodyAccount?: string;
      runId?: string;
      dryRun?: boolean;
      failed?: boolean;
      feeds: Record<
        string,
        { rows: Array<Record<string, unknown>>; checked?: string; warning?: string }
      >;
    }) {
      return ingestVerifiedSalikSnapshot(app, {
        accountId: partial.accountId ?? eliteAccountId,
        companyId: partial.companyId ?? eliteId,
        grantAccount: partial.grantAccount ?? "7000001",
        bodyAccount: partial.bodyAccount ?? "7000001",
        runId: partial.runId ?? randomUUID(),
        dryRun: partial.dryRun ?? false,
        failed: partial.failed ?? false,
        fresh: {
          feeds: Object.fromEntries(
            Object.entries(partial.feeds).map(([name, feed]) => [
              name,
              { ...feed, checked: feed.checked ?? checked() },
            ]),
          ),
        } as never,
      });
    }

    async function seedUser(kind: "admin" | "stranger") {
      const { hashPassword } = await import("src/lib/security/password");
      const { normalizeEmail } = await import("src/lib/security/normalize");
      const email = normalizeEmail(`salik-attach-${kind}-${run}@example.test`);
      const password = `salik-attach-${kind}-pass`;
      const role = await prisma.role.upsert({
        where: { key: `salik_attach_${kind}_${run}` },
        update: {},
        create: { key: `salik_attach_${kind}_${run}`, name: `salik_attach_${kind}_${run}` },
      });
      const keys =
        kind === "admin"
          ? ["violations.read", "violations.charge", "contracts.read", "contracts.reconcile"]
          : ["violations.read"];
      for (const key of keys) {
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
      const passwordHash = await hashPassword(password);
      await prisma.user.create({
        data: { email, name: `salik-attach-${kind}`, status: "ACTIVE", passwordHash },
      });
      const user = await prisma.user.findUniqueOrThrow({ where: { email } });
      await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });
      const login = await app.inject({
        method: "POST",
        url: "/auth/login",
        payload: { email, password },
      });
      assert.equal(login.statusCode, 200, login.body);
      return { userId: user.id, token: login.json().data.accessToken as string };
    }

    async function seedRental(input: {
      suffix: string;
      plate: string;
      status?: "ACTIVE" | "RETOUT" | "REVIEW" | "CLOSED";
      carOutAt?: Date;
      carInAt?: Date | null;
    }) {
      const vehicle = await prisma.vehicle.create({
        data: {
          companyId: eliteId,
          vehicleName: `Attach ${input.suffix}`,
          plateNumber: input.plate,
          operationalStatus: input.status === "ACTIVE" || !input.status ? "RENTED" : "AVAILABLE",
        },
      });
      const contract = await prisma.contract.create({
        data: {
          companyId: eliteId,
          contractNumber: `ATT-${run}-${input.suffix}`,
          status: input.status ?? "ACTIVE",
          vehicleId: vehicle.id,
          customerId,
          createdByUserId: adminUserId,
          priceType: "DAILY",
          rentalDays: 3,
          durationValue: 3,
          durationUnit: "DAY",
          agreedAmount: 900,
          collectionMode: "ELECTRONIC",
          carOut: {
            create: {
              performedByUserId: adminUserId,
              occurredAt: input.carOutAt ?? new Date("2026-12-10T06:00:00.000Z"),
              mileageOut: 10,
              fuelOut: "F",
            },
          },
          ...(input.carInAt
            ? {
                carIn: {
                  create: {
                    performedByUserId: adminUserId,
                    occurredAt: input.carInAt,
                    mileageIn: 40,
                    fuelIn: "1/2",
                  },
                },
              }
            : {}),
        },
      });
      return { vehicle, contract };
    }

    async function completeCarIn(contractId: string, occurredAt: Date) {
      const existing = await prisma.contractCarIn.findUnique({ where: { contractId } });
      if (!existing) {
        await prisma.contractCarIn.create({
          data: {
            contractId,
            performedByUserId: adminUserId,
            occurredAt,
            mileageIn: 40,
            fuelIn: "1/2",
          },
        });
      }
      await prisma.contract.update({
        where: { id: contractId },
        data: { status: "REVIEW" },
      });
      await withTransaction(prisma, async (tx) => {
        await attachPendingRoadLiabilitiesForReconciliationInTx(tx, contractId, adminUserId);
      });
    }

    before(async () => {
      if (!/haidara_test(?:\?|$)/.test(process.env.DATABASE_URL ?? "")) {
        throw new Error("salik financial attach refuses to run unless DATABASE_URL is haidara_test");
      }
      const { buildApp } = await import("src/app");
      app = await buildApp();
      prisma = app.prisma;
      setNotificationProviderForTests({
        name: "pushover-test",
        configured: true,
        send: async (payload) => {
          pushSends.push(payload.message);
          return { success: true, provider: "pushover", requestId: `req-${pushSends.length}` };
        },
      });
      eliteId = await testCompanyId(prisma, "ELITE");
      uniqueId = await testCompanyId(prisma, "UNIQUE");
      const eliteAccount = await prisma.tarsPortalAccount.upsert({
        where: { companyId_portal: { companyId: eliteId, portal: "SALIK" } },
        update: { enabled: true, dryRun: false },
        create: { companyId: eliteId, portal: "SALIK", enabled: true, dryRun: false },
      });
      eliteAccountId = eliteAccount.id;
      await prisma.tarsPortalAccount.upsert({
        where: { companyId_portal: { companyId: uniqueId, portal: "SALIK" } },
        update: { enabled: true, dryRun: false },
        create: { companyId: uniqueId, portal: "SALIK", enabled: true, dryRun: false },
      });
      const admin = await seedUser("admin");
      adminUserId = admin.userId;
      adminToken = admin.token;
      const stranger = await seedUser("stranger");
      strangerUserId = stranger.userId;
      strangerToken = stranger.token;
      customerId = (await prisma.customer.create({ data: { name: `Salik attach ${run}` } })).id;
      await prisma.salikFinancialPolicy.upsert({
        where: { companyId: eliteId },
        update: { financialEffectiveAt: new Date("2026-12-01T00:00:00.000Z") },
        create: { companyId: eliteId, financialEffectiveAt: new Date("2026-12-01T00:00:00.000Z") },
      });
    });

    after(async () => {
      await app.close();
    });

    test("A: ACTIVE rental registers 2300 fils once and Car-In attaches reconciliation", async () => {
      const plate = `EA ${run}`;
      const { vehicle, contract } = await seedRental({ suffix: "A", plate });
      await ingest({
        feeds: {
          trips: {
            rows: [
              { ref: `A630-${run}`, plate, at: "2026-12-12T10:00:00+04:00", place: "G1", amount: 630 },
              { ref: `A420-${run}`, plate, at: "2026-12-12T11:00:00+04:00", place: "G2", amount: 420 },
              { ref: `A0-${run}`, plate, at: "2026-12-12T12:00:00+04:00", place: "G3", amount: 0 },
            ],
          },
          parking: {
            rows: [
              {
                ref: `A1250-${run}`,
                plate,
                at: "2026-12-12T13:00:00+04:00",
                place: "Park",
                amount: 1250,
                due: 1250,
                paid: 0,
              },
            ],
          },
        },
      });
      const liabilities = await prisma.roadLiability.findMany({
        where: { vehicleId: vehicle.id, authoritativeSourceKey: "SALIK_MONITOR" },
      });
      assert.equal(liabilities.length, 3);
      assert.equal(sumFils(liabilities.map((row) => row.amount ?? 0)), 2300);
      assert.ok(liabilities.every((row) => row.collectionStatus === "OPEN"));
      assert.equal(
        await prisma.roadLiabilityCustomerCharge.count({
          where: { roadLiabilityId: { in: liabilities.map((row) => row.id) } },
        }),
        0,
      );
      assert.equal(await prisma.contractPayment.count({ where: { contractId: contract.id } }), 0);
      const zero = await prisma.salikCanonicalEvent.findFirstOrThrow({
        where: { officialRef: `A0-${run}` },
      });
      assert.equal(zero.eligibility, "INFORMATIONAL_ZERO");
      assert.equal(zero.liabilityId, null);
      const observations = await prisma.roadLiabilityObservation.findMany({
        where: { sourceKey: "SALIK_MONITOR", vehicleId: vehicle.id },
      });
      assert.equal(observations.filter((row) => row.liabilityId).length, 3);
      const chargeable = await prisma.domainOutboxEvent.findMany({
        where: {
          eventType: "road_liability.chargeable",
          aggregateId: { in: liabilities.map((row) => row.id) },
        },
      });
      assert.equal(chargeable.length, 3);
      assert.equal(
        await prisma.domainOutboxEvent.count({
          where: { eventType: "road_liability.received", aggregateId: { in: liabilities.map((row) => row.id) } },
        }),
        3,
      );
      const consumer = createRoadLiabilityOutboxConsumer(app);
      await consumer.runRoadLiabilityOutboxCycle();
      await consumer.runRoadLiabilityOutboxCycle();
      const notices = await prisma.notification.findMany({
        where: { userId: adminUserId, eventKey: "road_liability.chargeable" },
      });
      const related = notices.filter((row) =>
        liabilities.some((liability) => JSON.stringify(row.data ?? {}).includes(liability.id)),
      );
      assert.equal(related.length, 3);

      await completeCarIn(contract.id, new Date("2026-12-14T06:00:00.000Z"));
      const lines = await prisma.contractReconciliationLine.findMany({
        where: { reconciliation: { contractId: contract.id } },
      });
      assert.equal(sumFils(lines.map((row) => row.amount)), 2300);
      const totals = computeTotalsBreakdown(lines);
      assert.equal(totals.salikToll, 1050);
      assert.equal(totals.salikParking, 1250);
      assert.equal(totals.salik, 2300);
      await completeCarIn(contract.id, new Date("2026-12-14T06:00:00.000Z"));
      assert.equal(
        await prisma.contractReconciliationLine.count({
          where: { reconciliation: { contractId: contract.id } },
        }),
        3,
      );
    });

    test("B: pending toll posts after wallet recharge without a second liability", async () => {
      const plate = `EB ${run}`;
      const { vehicle } = await seedRental({ suffix: "B", plate });
      const ref = `BPEND-${run}`;
      await ingest({
        feeds: {
          pending: {
            rows: [
              {
                ref,
                plate,
                at: "2026-12-13T10:00:00+04:00",
                place: "G",
                amount: 420,
                due: 420,
              },
            ],
          },
        },
      });
      assert.equal(
        await prisma.roadLiability.count({
          where: { vehicleId: vehicle.id, authoritativeExternalReference: ref },
        }),
        1,
      );
      await ingest({
        feeds: {
          trips: {
            rows: [{ ref, plate, at: "2026-12-13T10:00:00+04:00", place: "G", amount: 420 }],
          },
          pending: { rows: [] },
          parking: {
            rows: [
              {
                ref: `BWAL-${run}`,
                plate,
                at: "2026-12-13T11:00:00+04:00",
                place: "P",
                amount: 600,
                due: 0,
                paid: 600,
              },
            ],
          },
        },
      });
      assert.equal(
        await prisma.roadLiability.count({
          where: { vehicleId: vehicle.id, type: { in: ["SALIK_TOLL", "SALIK_PARKING"] } },
        }),
        2,
      );
      const toll = await prisma.roadLiability.findFirstOrThrow({
        where: { vehicleId: vehicle.id, authoritativeExternalReference: ref },
      });
      assert.equal(toll.collectionStatus, "OPEN");
      assert.equal(
        await prisma.domainOutboxEvent.count({
          where: { eventType: "road_liability.chargeable", aggregateId: toll.id },
        }),
        1,
      );

      const pendingRef = `BOP-${run}`;
      const postedRef = `BTRIP-${run}`;
      await ingest({
        feeds: {
          pending: {
            rows: [
              {
                ref: pendingRef,
                plate,
                at: "2026-12-13T19:00:00+04:00",
                place: "G",
                amount: 420,
                due: 420,
              },
            ],
          },
        },
      });
      await ingest({ feeds: { pending: { rows: [] } } });
      await ingest({
        feeds: {
          trips: {
            rows: [
              {
                ref: postedRef,
                plate,
                at: "2026-12-13T19:00:00+04:00",
                place: "G",
                amount: 420,
              },
            ],
          },
        },
      });
      assert.equal(
        await prisma.roadLiability.count({
          where: {
            vehicleId: vehicle.id,
            authoritativeExternalReference: { in: [pendingRef, postedRef] },
          },
        }),
        1,
      );
    });

    test("C: late CLOSED toll creates one post-close receivable without reopening", async () => {
      const plate = `EC ${run}`;
      const { vehicle, contract } = await seedRental({
        suffix: "C",
        plate,
        status: "CLOSED",
        carInAt: new Date("2026-12-14T06:00:00.000Z"),
      });
      await ingest({
        feeds: {
          trips: {
            rows: [
              { ref: `CLATE-${run}`, plate, at: "2026-12-12T10:00:00+04:00", place: "G", amount: 630 },
            ],
          },
        },
      });
      const liability = await prisma.roadLiability.findFirstOrThrow({
        where: { vehicleId: vehicle.id, authoritativeExternalReference: `CLATE-${run}` },
      });
      const receivable = await prisma.contractPostCloseReceivable.findFirstOrThrow({
        where: { roadLiabilityId: liability.id },
      });
      assert.equal(receivable.amount, 630);
      assert.equal(receivable.status, "OPEN");
      const closed = await prisma.contract.findUniqueOrThrow({ where: { id: contract.id } });
      assert.equal(closed.status, "CLOSED");
      await attachEligibleSalikEvents(app, { accountId: eliteAccountId, companyId: eliteId });
      assert.equal(
        await prisma.contractPostCloseReceivable.count({ where: { roadLiabilityId: liability.id } }),
        1,
      );
    });

    test("D: employee may increase official 600 to 800 with audit and authorization", async () => {
      const plate = `ED ${run}`;
      const { vehicle, contract } = await seedRental({
        suffix: "D",
        plate,
        status: "REVIEW",
        carInAt: new Date("2026-12-14T06:00:00.000Z"),
      });
      await ingest({
        feeds: {
          parking: {
            rows: [
              {
                ref: `D600-${run}`,
                plate,
                at: "2026-12-12T13:00:00+04:00",
                place: "P",
                amount: 600,
                due: 600,
                paid: 0,
              },
            ],
          },
        },
      });
      const liability = await prisma.roadLiability.findFirstOrThrow({
        where: { vehicleId: vehicle.id, authoritativeExternalReference: `D600-${run}` },
      });
      const charge = await prisma.roadLiabilityCustomerCharge.findUniqueOrThrow({
        where: { roadLiabilityId: liability.id },
      });
      assert.equal(charge.officialAmountSnapshot, 600);
      assert.equal(charge.customerChargeAmount, 600);
      const unauthorized = await app.inject({
        method: "POST",
        url: `/road-liabilities/${liability.id}/customer-charge/confirm`,
        headers: { authorization: `Bearer ${strangerToken}` },
        payload: { customerChargeAmount: 800, adjustmentReason: "Admin fee" },
      });
      assert.equal(unauthorized.statusCode, 403);
      const missingReason = await app.inject({
        method: "POST",
        url: `/road-liabilities/${liability.id}/customer-charge/confirm`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { customerChargeAmount: 800 },
      });
      assert.equal(missingReason.statusCode, 422);
      assert.equal(missingReason.json().error.context.reason, "ADJUSTMENT_REASON_REQUIRED");
      const reduced = await app.inject({
        method: "POST",
        url: `/road-liabilities/${liability.id}/customer-charge/confirm`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { customerChargeAmount: 500, adjustmentReason: "Discount" },
      });
      assert.equal(reduced.statusCode, 422);
      assert.equal(reduced.json().error.context.reason, "CUSTOMER_CHARGE_BELOW_OFFICIAL");
      const increased = await app.inject({
        method: "POST",
        url: `/road-liabilities/${liability.id}/customer-charge/confirm`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { customerChargeAmount: 800, adjustmentReason: "Administration fee" },
      });
      assert.equal(increased.statusCode, 200, increased.body);
      const updated = await prisma.roadLiabilityCustomerCharge.findUniqueOrThrow({
        where: { roadLiabilityId: liability.id },
      });
      assert.equal(updated.officialAmountSnapshot, 600);
      assert.equal(updated.customerChargeAmount, 800);
      assert.equal(updated.adjustmentAmount, 200);
      assert.equal(updated.confirmedByUserId, adminUserId);
      const audit = await prisma.auditLog.findFirst({
        where: { action: "ROAD_LIABILITY_CHARGE_INCREASED", entityId: updated.id },
      });
      assert.ok(audit);
      assert.equal(audit?.actorUserId, adminUserId);
      const line = await prisma.contractReconciliationLine.findFirstOrThrow({
        where: { roadLiabilityId: liability.id },
      });
      assert.equal(line.amount, 800);
      const recon = await prisma.contractReconciliation.findUniqueOrThrow({
        where: { contractId: contract.id },
      });
      assert.equal(recon.finalAmount, 800);
      void strangerUserId;
    });

    test("E: date-only parking and spanning custody stay review unless one window covers the day", async () => {
      const plate = `EE ${run}`;
      const covering = await seedRental({
        suffix: "E1",
        plate,
        carOutAt: new Date("2026-12-11T06:00:00.000Z"),
        carInAt: new Date("2026-12-13T06:00:00.000Z"),
        status: "REVIEW",
      });
      await ingest({
        feeds: {
          parking: {
            rows: [
              {
                ref: `EDAY-${run}`,
                plate,
                at: "12 ديسمبر 2026",
                place: "P",
                amount: 1250,
                due: 1250,
                paid: 0,
              },
            ],
          },
        },
      });
      const covered = await prisma.salikCanonicalEvent.findFirstOrThrow({
        where: { officialRef: `EDAY-${run}` },
      });
      assert.equal(covered.occurrencePrecision, "DATE_ONLY");
      assert.equal(covered.attributionStatus, "MATCHED");
      assert.equal(covered.attributedContractId, covering.contract.id);
      assert.ok(covered.liabilityId);

      const plate2 = `EF ${run}`;
      const first = await seedRental({
        suffix: "E2A",
        plate: plate2,
        carOutAt: new Date("2026-12-10T06:00:00.000Z"),
        carInAt: new Date("2026-12-12T08:00:00.000Z"),
        status: "CLOSED",
      });
      await prisma.contract.create({
        data: {
          companyId: eliteId,
          contractNumber: `ATT-${run}-E2B`,
          status: "ACTIVE",
          vehicleId: first.vehicle.id,
          customerId,
          createdByUserId: adminUserId,
          priceType: "DAILY",
          rentalDays: 2,
          durationValue: 2,
          durationUnit: "DAY",
          agreedAmount: 600,
          collectionMode: "ELECTRONIC",
          carOut: {
            create: {
              performedByUserId: adminUserId,
              occurredAt: new Date("2026-12-12T08:00:00.000Z"),
              mileageOut: 40,
              fuelOut: "F",
            },
          },
        },
      });
      await ingest({
        feeds: {
          parking: {
            rows: [
              {
                ref: `ESPAN-${run}`,
                plate: plate2,
                at: "12 ديسمبر 2026",
                place: "P",
                amount: 1250,
                due: 1250,
                paid: 0,
              },
            ],
          },
        },
      });
      const spanned = await prisma.salikCanonicalEvent.findFirstOrThrow({
        where: { officialRef: `ESPAN-${run}` },
      });
      assert.equal(spanned.liabilityId, null);
      assert.ok(
        await prisma.salikIngestException.findFirst({
          where: { officialRef: `ESPAN-${run}`, reason: "PARKING_DATE_ONLY_UNRESOLVED" },
        }),
      );

      await ingest({
        feeds: {
          parking: {
            rows: [
              {
                ref: `EMULTI-${run}`,
                plate: plate2,
                at: "2026-12-12T07:00:00+04:00",
                entryAt: "2026-12-12T07:00:00+04:00",
                exitAt: "2026-12-12T14:00:00+04:00",
                place: "P",
                amount: 800,
                due: 800,
                paid: 0,
              },
            ],
          },
        },
      });
      const multi = await prisma.salikCanonicalEvent.findFirstOrThrow({
        where: { officialRef: `EMULTI-${run}` },
      });
      assert.equal(multi.liabilityId, null);
      assert.ok(
        await prisma.salikIngestException.findFirst({
          where: { officialRef: `EMULTI-${run}`, reason: "PARKING_MULTI_RENTER" },
        }),
      );
    });

    test("F: concurrent import, crash recovery and repeated processing stay unique", async () => {
      const plate = `EG ${run}`;
      const { vehicle } = await seedRental({ suffix: "F", plate });
      const runId = randomUUID();
      const payload = {
        runId,
        feeds: {
          trips: {
            rows: [
              { ref: `FCON-${run}`, plate, at: "2026-12-12T10:00:00+04:00", place: "G", amount: 420 },
            ],
          },
        },
      };
      await Promise.all([ingest(payload), ingest(payload)]);
      assert.equal(
        await prisma.roadLiability.count({
          where: { vehicleId: vehicle.id, authoritativeExternalReference: `FCON-${run}` },
        }),
        1,
      );
      await ingest(payload);
      await attachEligibleSalikEvents(app, { accountId: eliteAccountId });
      assert.equal(
        await prisma.roadLiability.count({
          where: { vehicleId: vehicle.id, authoritativeExternalReference: `FCON-${run}` },
        }),
        1,
      );

      const crashRun = randomUUID();
      await prisma.salikIngestRun.create({
        data: {
          accountId: eliteAccountId,
          companyId: eliteId,
          runId: crashRun,
          status: "STARTED",
          dryRun: false,
          ingestedFeeds: [],
          skippedFeeds: [],
        },
      });
      await ingest({
        runId: crashRun,
        feeds: {
          trips: {
            rows: [
              { ref: `FCRASH-${run}`, plate, at: "2026-12-12T15:00:00+04:00", place: "G", amount: 630 },
            ],
          },
        },
      });
      assert.equal(
        await prisma.roadLiability.count({
          where: { vehicleId: vehicle.id, authoritativeExternalReference: `FCRASH-${run}` },
        }),
        1,
      );

      const liability = await prisma.roadLiability.findFirstOrThrow({
        where: { vehicleId: vehicle.id, authoritativeExternalReference: `FCON-${run}` },
      });
      await prisma.roadLiability.update({
        where: { id: liability.id },
        data: { collectionStatus: "SETTLED" },
      });
      await ingest({
        feeds: {
          trips: {
            rows: [
              { ref: `FCON-${run}`, plate, at: "2026-12-12T10:00:00+04:00", place: "G", amount: 420 },
            ],
          },
        },
      });
      const settled = await prisma.roadLiability.findUniqueOrThrow({ where: { id: liability.id } });
      assert.equal(settled.collectionStatus, "SETTLED");
      assert.equal(
        await prisma.roadLiability.count({
          where: { vehicleId: vehicle.id, authoritativeExternalReference: `FCON-${run}` },
        }),
        1,
      );
    });

    test("G: disabled flags, missing effective time, dry-run, mismatch, history and zero stay uncharged", async () => {
      const plate = `EH ${run}`;
      const { vehicle } = await seedRental({ suffix: "G", plate });
      process.env.SALIK_FINANCIAL_ATTACH_ENABLED = "false";
      await ingest({
        feeds: {
          trips: {
            rows: [
              { ref: `GOFF-${run}`, plate, at: "2026-12-12T10:00:00+04:00", place: "G", amount: 420 },
            ],
          },
        },
      });
      process.env.SALIK_FINANCIAL_ATTACH_ENABLED = "true";
      assert.equal(
        await prisma.roadLiability.count({
          where: { vehicleId: vehicle.id, authoritativeExternalReference: `GOFF-${run}` },
        }),
        0,
      );

      await prisma.salikFinancialPolicy.update({
        where: { companyId: eliteId },
        data: { financialEffectiveAt: null },
      });
      await ingest({
        feeds: {
          trips: {
            rows: [
              { ref: `GNONE-${run}`, plate, at: "2026-12-12T11:00:00+04:00", place: "G", amount: 420 },
            ],
          },
        },
      });
      assert.equal(
        await prisma.roadLiability.count({
          where: { vehicleId: vehicle.id, authoritativeExternalReference: `GNONE-${run}` },
        }),
        0,
      );
      await prisma.salikFinancialPolicy.update({
        where: { companyId: eliteId },
        data: { financialEffectiveAt: new Date("2026-12-01T00:00:00.000Z") },
      });

      const dry = await ingest({
        dryRun: true,
        feeds: {
          trips: {
            rows: [
              { ref: `GDRY-${run}`, plate, at: "2026-12-12T12:00:00+04:00", place: "G", amount: 420 },
            ],
          },
        },
      });
      assert.equal(dry.skipped, true);
      const mismatch = await ingest({
        bodyAccount: "7000999",
        feeds: {
          trips: {
            rows: [
              { ref: `GMIS-${run}`, plate, at: "2026-12-12T12:30:00+04:00", place: "G", amount: 420 },
            ],
          },
        },
      });
      assert.equal(mismatch.reason, "ACCOUNT_MISMATCH");
      await ingest({
        feeds: {
          trips: {
            warning: "COUNT_MISMATCH",
            rows: [
              { ref: `GBAD-${run}`, plate, at: "2026-12-12T13:00:00+04:00", place: "G", amount: 420 },
            ],
          },
        },
      });
      await ingest({
        feeds: {
          trips: {
            rows: [
              { ref: `GHIST-${run}`, plate, at: "2026-11-20T10:00:00+04:00", place: "G", amount: 420 },
              { ref: `GZERO-${run}`, plate, at: "2026-12-12T14:00:00+04:00", place: "G", amount: 0 },
            ],
          },
        },
      });
      assert.equal(
        await prisma.salikCanonicalEvent.count({
          where: { officialRef: { in: [`GDRY-${run}`, `GMIS-${run}`, `GBAD-${run}`] } },
        }),
        0,
      );
      const historical = await prisma.salikCanonicalEvent.findFirstOrThrow({
        where: { officialRef: `GHIST-${run}` },
      });
      assert.equal(historical.liabilityId, null);
      const zero = await prisma.salikCanonicalEvent.findFirstOrThrow({
        where: { officialRef: `GZERO-${run}` },
      });
      assert.equal(zero.liabilityId, null);
      assert.equal(
        await prisma.roadLiability.count({
          where: {
            vehicleId: vehicle.id,
            authoritativeExternalReference: { in: [`GHIST-${run}`, `GZERO-${run}`] },
          },
        }),
        0,
      );
    });

    test("H: GPS upgrades, manual/TARS collisions, corrections and paid charges stay protected", async () => {
      const plate = `EI ${run}`;
      const { vehicle, contract } = await seedRental({ suffix: "H", plate });
      const gps = await prisma.roadLiability.create({
        data: {
          type: "SALIK_TOLL",
          vehicleId: vehicle.id,
          occurredAt: new Date("2026-12-12T06:00:00.000Z"),
          confirmationStatus: "PENDING_CONFIRMATION",
          attributionStatus: "UNRESOLVED",
          collectionStatus: "NOT_READY",
        },
      });
      await ingest({
        feeds: {
          trips: {
            rows: [
              { ref: `HGPS-${run}`, plate, at: "2026-12-12T10:00:00+04:00", place: "G", amount: 420 },
            ],
          },
        },
      });
      const upgraded = await prisma.roadLiability.findUniqueOrThrow({ where: { id: gps.id } });
      assert.equal(upgraded.confirmationStatus, "CONFIRMED");
      assert.equal(upgraded.amount, 420);
      assert.equal(upgraded.authoritativeSourceKey, "SALIK_MONITOR");
      assert.equal(
        await prisma.roadLiability.count({
          where: { vehicleId: vehicle.id, type: "SALIK_TOLL" },
        }),
        1,
      );

      await prisma.roadLiability.create({
        data: {
          type: "SALIK_TOLL",
          vehicleId: vehicle.id,
          occurredAt: new Date("2026-12-12T08:00:00.000Z"),
          amount: 420,
          currency: "AED",
          confirmationStatus: "CONFIRMED",
          attributionStatus: "MATCHED",
          collectionStatus: "OPEN",
          attributedContractId: contract.id,
          staffEnteredByUserId: adminUserId,
          confirmedAt: new Date(),
        },
      });
      await ingest({
        feeds: {
          trips: {
            rows: [
              { ref: `HMAN-${run}`, plate, at: "2026-12-12T12:00:00+04:00", place: "G", amount: 420 },
            ],
          },
        },
      });
      const manualEvent = await prisma.salikCanonicalEvent.findFirstOrThrow({
        where: { officialRef: `HMAN-${run}` },
      });
      assert.equal(manualEvent.liabilityId, null);

      await prisma.roadLiabilityObservation.create({
        data: {
          sourceKey: "TARS",
          authoritative: true,
          ingestionFingerprint: `tars-${run}`,
          eventType: "SALIK_TOLL",
          vehicleId: vehicle.id,
          occurredAt: new Date("2026-12-12T09:00:00.000Z"),
          receivedAt: new Date(),
          externalReference: `HTARS-${run}`,
        },
      });
      await ingest({
        feeds: {
          trips: {
            rows: [
              { ref: `HTARS-${run}`, plate, at: "2026-12-12T13:00:00+04:00", place: "G", amount: 630 },
            ],
          },
        },
      });
      const tarsEvent = await prisma.salikCanonicalEvent.findFirstOrThrow({
        where: { officialRef: `HTARS-${run}` },
      });
      assert.equal(tarsEvent.liabilityId, null);

      await ingest({
        feeds: {
          trips: {
            rows: [
              { ref: `HCOR-${run}`, plate, at: "2026-12-12T16:00:00+04:00", place: "G", amount: 420 },
            ],
          },
        },
      });
      await ingest({
        feeds: {
          trips: {
            rows: [
              { ref: `HCOR-${run}`, plate, at: "2026-12-12T16:00:00+04:00", place: "G", amount: 630 },
            ],
          },
        },
      });
      const corrected = await prisma.roadLiability.findFirstOrThrow({
        where: { vehicleId: vehicle.id, authoritativeExternalReference: `HCOR-${run}` },
      });
      assert.equal(corrected.amount, 420);
      assert.ok(
        await prisma.salikIngestException.findFirst({
          where: { officialRef: `HCOR-${run}`, reason: "AMOUNT_CORRECTION" },
        }),
      );

      await prisma.roadLiability.update({
        where: { id: corrected.id },
        data: { collectionStatus: "SETTLED" },
      });
      await attachEligibleSalikEvents(app, { accountId: eliteAccountId });
      const paid = await prisma.roadLiability.findUniqueOrThrow({ where: { id: corrected.id } });
      assert.equal(paid.collectionStatus, "SETTLED");
      assert.equal(paid.amount, 420);
    });
  });
}
