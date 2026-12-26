import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "@prisma/client";
import { companyId as testCompanyId } from "tests/helpers/operating-company";
import {
  ingestVerifiedSalikSnapshot,
  recoverUnfinishedSalikIngest,
} from "src/modules/integrations/tars-portal/salik/financial-ingest";
import { createTarsFinesIngestService } from "src/modules/integrations/tars-portal/fines/fines.ingest";
import { sumFils } from "src/modules/money/fils";

const RUN =
  process.env.RUN_INTEGRATION === "true" && Boolean(process.env.TEST_DATABASE_URL);

if (!RUN) {
  test("salik financial ingest skipped", { skip: true });
} else {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;
  process.env.SALIK_FINANCIAL_INGEST_ENABLED = "true";
  process.env.SALIK_FINANCIAL_ATTACH_ENABLED = "false";

  describe("salik financial ingest", { concurrency: false }, () => {
    let app: FastifyInstance;
    let prisma: PrismaClient;
    const plateNum = String(Date.now()).slice(-6);
    const run = plateNum;
    let eliteId = 0;
    let uniqueId = 0;
    let eliteAccountId = "";
    let uniqueAccountId = "";
    let userId = 0;
    let customerId = 0;
    let vehicleId = 0;
    let plate = "";
    const checked = () => new Date().toISOString();

    async function financialCounts() {
      return {
        liabilities: await prisma.roadLiability.count(),
        charges: await prisma.roadLiabilityCustomerCharge.count(),
        recon: await prisma.contractReconciliationLine.count(),
        receivables: await prisma.contractPostCloseReceivable.count(),
        outbox: await prisma.domainOutboxEvent.count({
          where: { eventType: { startsWith: "road_liability." } },
        }),
      };
    }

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

    before(async () => {
      if (!/haidara_test(?:\?|$)/.test(process.env.DATABASE_URL ?? "")) {
        throw new Error("salik financial ingest refuses to run unless DATABASE_URL is haidara_test");
      }
      const { buildApp } = await import("src/app");
      app = await buildApp();
      prisma = app.prisma;
      eliteId = await testCompanyId(prisma, "ELITE");
      uniqueId = await testCompanyId(prisma, "UNIQUE");
      const eliteAccount = await prisma.tarsPortalAccount.upsert({
        where: { companyId_portal: { companyId: eliteId, portal: "SALIK" } },
        update: { enabled: true, dryRun: false },
        create: { companyId: eliteId, portal: "SALIK", enabled: true, dryRun: false },
      });
      const uniqueAccount = await prisma.tarsPortalAccount.upsert({
        where: { companyId_portal: { companyId: uniqueId, portal: "SALIK" } },
        update: { enabled: true, dryRun: false },
        create: { companyId: uniqueId, portal: "SALIK", enabled: true, dryRun: false },
      });
      eliteAccountId = eliteAccount.id;
      uniqueAccountId = uniqueAccount.id;
      const user = await prisma.user.findFirstOrThrow({ where: { status: "ACTIVE" } });
      userId = user.id;
      customerId = (await prisma.customer.create({ data: { name: `Salik ingest ${run}` } })).id;
      plate = `EK ${plateNum}`;
      const vehicle = await prisma.vehicle.create({
        data: {
          companyId: eliteId,
          vehicleName: `Salik ${run}`,
          plateNumber: plate,
          operationalStatus: "AVAILABLE",
        },
      });
      vehicleId = vehicle.id;
      await prisma.contract.create({
        data: {
          companyId: eliteId,
          contractNumber: `SALIK-${run}-A`,
          status: "ACTIVE",
          vehicleId,
          customerId,
          createdByUserId: userId,
          priceType: "DAILY",
          rentalDays: 3,
          durationValue: 3,
          durationUnit: "DAY",
          agreedAmount: 900,
          collectionMode: "ELECTRONIC",
          carOut: {
            create: {
              performedByUserId: userId,
              occurredAt: new Date("2026-12-10T06:00:00.000Z"),
              mileageOut: 10,
              fuelOut: "F",
            },
          },
        },
      });
      await prisma.salikFinancialPolicy.upsert({
        where: { companyId: eliteId },
        update: { financialEffectiveAt: new Date("2026-12-01T00:00:00.000Z") },
        create: { companyId: eliteId, financialEffectiveAt: new Date("2026-12-01T00:00:00.000Z") },
      });
    });

    after(async () => {
      await app.close();
    });

    test("ingests 420/630 tolls and 1250 parking as one 2300 fils set without financial side effects", async () => {
      const before = await financialCounts();
      const result = await ingest({
        feeds: {
          trips: {
            rows: [
              { ref: `T420-${run}`, plate, at: "2026-12-12T10:00:00+04:00", place: "G1", amount: 420 },
              { ref: `T630-${run}`, plate, at: "2026-12-12T11:00:00+04:00", place: "G2", amount: 630 },
              { ref: `T0-${run}`, plate, at: "2026-12-12T12:00:00+04:00", place: "G3", amount: 0 },
            ],
          },
          parking: {
            rows: [
              {
                ref: `P1250-${run}`,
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
      assert.equal(result.skipped, false);
      const events = await prisma.salikCanonicalEvent.findMany({
        where: {
          accountId: eliteAccountId,
          officialRef: { in: [`T420-${run}`, `T630-${run}`, `P1250-${run}`] },
        },
      });
      assert.equal(sumFils(events.map((row) => row.amountFils ?? 0)), 2300);
      const matched = events.find((row) => row.officialRef === `T420-${run}`);
      assert.equal(matched?.eligibility, "ELIGIBLE_FOR_15D");
      assert.equal(matched?.attributionStatus, "MATCHED");
      const zero = await prisma.salikCanonicalEvent.findFirstOrThrow({
        where: { officialRef: `T0-${run}` },
      });
      assert.equal(zero.eligibility, "INFORMATIONAL_ZERO");
      const observations = await prisma.roadLiabilityObservation.findMany({
        where: { sourceKey: "SALIK_MONITOR", vehicleId },
      });
      assert.ok(observations.every((row) => row.liabilityId == null));
      assert.deepEqual(await financialCounts(), before);
    });

    test("keeps missing amounts distinct from zero and skips COUNT_MISMATCH inside PARTIAL", async () => {
      await ingest({
        feeds: {
          trips: {
            warning: "COUNT_MISMATCH",
            rows: [{ ref: `MIS-${run}`, plate, at: "2026-12-12T14:00:00+04:00", place: "G", amount: 420 }],
          },
          parking: {
            rows: [
              {
                ref: `MISS-${run}`,
                plate,
                at: "2026-12-12T15:00:00+04:00",
                place: "P",
                due: 0,
                paid: 0,
              },
            ],
          },
        },
      });
      assert.equal(await prisma.salikCanonicalEvent.count({ where: { officialRef: `MIS-${run}` } }), 0);
      const missing = await prisma.salikCanonicalEvent.findFirstOrThrow({
        where: { officialRef: `MISS-${run}` },
      });
      assert.equal(missing.amountFils, null);
      assert.equal(missing.eligibility, "MISSING_AMOUNT");
    });

    test("dedupes pending-to-posted, parking payment changes, repeats and overlapping windows", async () => {
      const ref = `PEND-${run}`;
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
                expires: "20 ديسمبر 2026 11:59:59 ص",
              },
            ],
          },
        },
      });
      await ingest({
        feeds: {
          trips: {
            rows: [{ ref, plate, at: "2026-12-13T10:00:00+04:00", place: "G", amount: 420 }],
          },
          pending: { rows: [] },
        },
      });
      const tolls = await prisma.salikCanonicalEvent.findMany({
        where: { accountId: eliteAccountId, officialRef: ref },
      });
      assert.equal(tolls.length, 1);
      assert.equal(tolls[0]!.pendingSeen, true);
      assert.equal(tolls[0]!.postedSeen, true);

      const parkRef = `PARKSTAT-${run}`;
      await ingest({
        feeds: {
          parking: {
            rows: [
              {
                ref: parkRef,
                plate,
                at: "2026-12-13T14:00:00+04:00",
                place: "P",
                amount: 600,
                due: 600,
                paid: 0,
              },
            ],
          },
        },
      });
      await ingest({
        feeds: {
          parking: {
            rows: [
              {
                ref: parkRef,
                plate,
                at: "2026-12-13T14:00:00+04:00",
                place: "P",
                amount: 600,
                due: 0,
                paid: 600,
              },
            ],
          },
        },
      });
      const parking = await prisma.salikCanonicalEvent.findFirstOrThrow({
        where: { officialRef: parkRef },
      });
      assert.equal(parking.amountFils, 600);
      assert.equal(parking.officePaidFils, 600);
      assert.equal(await prisma.salikFeedAppearance.count({ where: { officialRef: parkRef } }), 2);

      const distinctA = `DIST-A-${run}`;
      const distinctB = `DIST-B-${run}`;
      await ingest({
        feeds: {
          trips: {
            rows: [
              { ref: distinctA, plate, at: "2026-12-13T16:00:00+04:00", place: "G", amount: 420 },
              { ref: distinctB, plate, at: "2026-12-13T16:00:30+04:00", place: "G", amount: 420 },
            ],
          },
        },
      });
      assert.equal(
        await prisma.salikCanonicalEvent.count({
          where: { officialRef: { in: [distinctA, distinctB] } },
        }),
        2,
      );
    });

    test("holds pending-to-posted pairs for review when official refs use different namespaces", async () => {
      await ingest({
        feeds: {
          pending: {
            rows: [
              {
                ref: `OP-${run}`,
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
                ref: `TRIP-${run}`,
                plate,
                at: "2026-12-13T19:00:00+04:00",
                place: "G",
                amount: 420,
              },
            ],
          },
        },
      });
      const pendingEvent = await prisma.salikCanonicalEvent.findFirstOrThrow({
        where: { officialRef: `OP-${run}` },
      });
      const postedEvent = await prisma.salikCanonicalEvent.findFirstOrThrow({
        where: { officialRef: `TRIP-${run}` },
      });
      assert.equal(pendingEvent.eligibility, "REVIEW");
      assert.equal(postedEvent.eligibility, "REVIEW");
      assert.equal(
        await prisma.salikCanonicalEvent.count({
          where: { officialRef: { in: [`OP-${run}`, `TRIP-${run}`] } },
        }),
        2,
      );
      assert.ok(
        await prisma.salikIngestException.findFirst({
          where: { officialRef: `TRIP-${run}`, reason: "CROSS_FEED_IDENTITY_UNRESOLVED" },
        }),
      );
    });

    test("records pending disappearance without treating it as payment", async () => {
      const ref = `GONE-${run}`;
      await ingest({
        feeds: {
          pending: {
            rows: [{ ref, plate, at: "2026-12-13T18:00:00+04:00", place: "G", amount: 420, due: 420 }],
          },
        },
      });
      await ingest({ feeds: { pending: { rows: [] } } });
      const event = await prisma.salikCanonicalEvent.findFirstOrThrow({ where: { officialRef: ref } });
      assert.equal(event.amountFils, 420);
      assert.equal(event.postedSeen, false);
      assert.ok(
        await prisma.salikIngestException.findFirst({
          where: { officialRef: ref, reason: "PENDING_DISAPPEARED" },
        }),
      );
    });

    test("skips stale, failed, dry-run, mismatched, disabled, and retained-only feeds", async () => {
      const stale = await ingest({
        feeds: {
          trips: {
            checked: "2020-01-01T00:00:00.000Z",
            rows: [{ ref: `STALE-${run}`, plate, at: "2026-12-12T10:00:00+04:00", place: "G", amount: 420 }],
          },
        },
      });
      assert.equal(stale.created, 0);
      assert.equal(await prisma.salikCanonicalEvent.count({ where: { officialRef: `STALE-${run}` } }), 0);

      const failed = await ingest({
        failed: true,
        feeds: {
          trips: { rows: [{ ref: `FAIL-${run}`, plate, at: "2026-12-12T10:00:00+04:00", place: "G", amount: 420 }] },
        },
      });
      assert.equal(failed.reason, "FAILED");

      const dry = await ingest({
        dryRun: true,
        feeds: {
          trips: { rows: [{ ref: `DRY-${run}`, plate, at: "2026-12-12T10:00:00+04:00", place: "G", amount: 420 }] },
        },
      });
      assert.equal(dry.reason, "DRY_RUN");

      const mismatch = await ingest({
        bodyAccount: "999",
        feeds: {
          trips: { rows: [{ ref: `ACC-${run}`, plate, at: "2026-12-12T10:00:00+04:00", place: "G", amount: 420 }] },
        },
      });
      assert.equal(mismatch.reason, "ACCOUNT_MISMATCH");

      const company = await ingest({
        companyId: uniqueId,
        feeds: {
          trips: { rows: [{ ref: `CO-${run}`, plate, at: "2026-12-12T10:00:00+04:00", place: "G", amount: 420 }] },
        },
      });
      assert.equal(company.reason, "COMPANY_MISMATCH");

      process.env.SALIK_FINANCIAL_INGEST_ENABLED = "false";
      const disabled = await ingest({
        feeds: {
          trips: { rows: [{ ref: `OFF-${run}`, plate, at: "2026-12-12T10:00:00+04:00", place: "G", amount: 420 }] },
        },
      });
      process.env.SALIK_FINANCIAL_INGEST_ENABLED = "true";
      assert.equal(disabled.reason, "DISABLED");
    });

    test("keeps company isolation, historical custody, consecutive rentals and ambiguous plates", async () => {
      const uniquePlate = `UQ ${plateNum}`;
      await prisma.vehicle.create({
        data: {
          companyId: uniqueId,
          vehicleName: `Unique ${run}`,
          plateNumber: uniquePlate,
          operationalStatus: "AVAILABLE",
        },
      });
      await ingest({
        feeds: {
          trips: {
            rows: [
              { ref: `ISO-${run}`, plate: uniquePlate, at: "2026-12-12T10:00:00+04:00", place: "G", amount: 420 },
            ],
          },
        },
      });
      const isolated = await prisma.salikCanonicalEvent.findFirstOrThrow({
        where: { officialRef: `ISO-${run}` },
      });
      assert.equal(isolated.vehicleId, null);
      assert.equal(isolated.eligibility, "REVIEW");

      await ingest({
        feeds: {
          trips: {
            rows: [{ ref: `PRE-${run}`, plate, at: "2026-12-09T10:00:00+04:00", place: "G", amount: 420 }],
          },
        },
      });
      const unmatched = await prisma.salikCanonicalEvent.findFirstOrThrow({
        where: { officialRef: `PRE-${run}` },
      });
      assert.equal(unmatched.attributionStatus, "UNMATCHED");

      await prisma.contract.updateMany({
        where: { contractNumber: `SALIK-${run}-A` },
        data: { status: "CLOSED" },
      });
      await prisma.contractCarIn.create({
        data: {
          contractId: (await prisma.contract.findFirstOrThrow({ where: { contractNumber: `SALIK-${run}-A` } }))
            .id,
          occurredAt: new Date("2026-12-14T06:00:00.000Z"),
          mileageIn: 40,
          fuelIn: "1/2",
        },
      });
      await prisma.contract.create({
        data: {
          companyId: eliteId,
          contractNumber: `SALIK-${run}-B`,
          status: "ACTIVE",
          vehicleId,
          customerId,
          createdByUserId: userId,
          priceType: "DAILY",
          rentalDays: 2,
          durationValue: 2,
          durationUnit: "DAY",
          agreedAmount: 600,
          collectionMode: "CASH",
          carOut: {
            create: {
              performedByUserId: userId,
              occurredAt: new Date("2026-12-15T06:00:00.000Z"),
              mileageOut: 40,
              fuelOut: "F",
            },
          },
        },
      });
      await ingest({
        feeds: {
          trips: {
            rows: [{ ref: `HIST-${run}`, plate, at: "2026-12-12T15:00:00+04:00", place: "G", amount: 630 }],
          },
        },
      });
      const historical = await prisma.salikCanonicalEvent.findFirstOrThrow({
        where: { officialRef: `HIST-${run}` },
      });
      const first = await prisma.contract.findFirstOrThrow({ where: { contractNumber: `SALIK-${run}-A` } });
      assert.equal(historical.attributedContractId, first.id);

      await ingest({
        feeds: {
          parking: {
            rows: [
              {
                ref: `SPAN-${run}`,
                plate,
                at: "2026-12-13T10:00:00+04:00",
                entryAt: "2026-12-13T10:00:00+04:00",
                exitAt: "2026-12-15T12:00:00+04:00",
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
        where: { officialRef: `SPAN-${run}` },
      });
      assert.equal(spanned.eligibility, "REVIEW");
      assert.ok(
        await prisma.salikIngestException.findFirst({
          where: { officialRef: `SPAN-${run}`, reason: "PARKING_MULTI_RENTER" },
        }),
      );
    });

    test("records GPS, manual and TARS collisions, amount corrections, missing amounts and effective-time bounds", async () => {
      await prisma.roadLiability.create({
        data: {
          type: "SALIK_TOLL",
          vehicleId,
          occurredAt: new Date("2026-12-16T06:00:00.000Z"),
          amount: null,
          confirmationStatus: "PENDING_CONFIRMATION",
          attributionStatus: "UNRESOLVED",
          collectionStatus: "NOT_READY",
          authoritativeSourceKey: "GPS_INFERENCE",
        },
      });
      await ingest({
        feeds: {
          trips: {
            rows: [{ ref: `GPS-${run}`, plate, at: "2026-12-16T10:00:00+04:00", place: "G", amount: 420 }],
          },
        },
      });
      const gpsEvent = await prisma.salikCanonicalEvent.findFirstOrThrow({
        where: { officialRef: `GPS-${run}` },
      });
      assert.equal(gpsEvent.eligibility, "REVIEW");
      assert.ok(
        await prisma.salikIngestException.findFirst({
          where: { officialRef: `GPS-${run}`, reason: "COLLISION_GPS" },
        }),
      );

      await prisma.roadLiability.create({
        data: {
          type: "SALIK_TOLL",
          vehicleId,
          occurredAt: new Date("2026-12-16T07:00:00.000Z"),
          amount: 420,
          currency: "AED",
          confirmationStatus: "CONFIRMED",
          attributionStatus: "MATCHED",
          collectionStatus: "OPEN",
          staffEnteredByUserId: userId,
          staffEnteredAt: new Date("2026-12-16T07:00:00.000Z"),
        },
      });
      await ingest({
        feeds: {
          trips: {
            rows: [{ ref: `MAN-${run}`, plate, at: "2026-12-16T11:00:00+04:00", place: "G", amount: 420 }],
          },
        },
      });
      assert.ok(
        await prisma.salikIngestException.findFirst({
          where: { officialRef: `MAN-${run}`, reason: "COLLISION_MANUAL" },
        }),
      );

      await prisma.roadLiabilityObservation.create({
        data: {
          sourceKey: "SALIK",
          authoritative: true,
          externalEventId: `legacy-obs-${run}`,
          ingestionFingerprint: `legacy-fp-${run}`,
          eventType: "SALIK_TOLL",
          vehicleId,
          occurredAt: new Date("2026-12-16T08:00:00.000Z"),
          amount: 420,
          currency: "AED",
          externalReference: `TARS-${run}`,
          receivedAt: new Date(),
        },
      });
      await ingest({
        feeds: {
          trips: {
            rows: [{ ref: `TARS-${run}`, plate, at: "2026-12-16T12:00:00+04:00", place: "G", amount: 420 }],
          },
        },
      });
      assert.ok(
        await prisma.salikIngestException.findFirst({
          where: { officialRef: `TARS-${run}`, reason: "COLLISION_TARS" },
        }),
      );

      await ingest({
        feeds: {
          trips: {
            rows: [{ ref: `CORR-${run}`, plate, at: "2026-12-16T13:00:00+04:00", place: "G", amount: 420 }],
          },
        },
      });
      await ingest({
        feeds: {
          trips: {
            rows: [{ ref: `CORR-${run}`, plate, at: "2026-12-16T13:00:00+04:00", place: "G", amount: 630 }],
          },
        },
      });
      const corrected = await prisma.salikCanonicalEvent.findFirstOrThrow({
        where: { officialRef: `CORR-${run}` },
      });
      assert.equal(corrected.amountFils, 420);
      assert.ok(
        await prisma.salikIngestException.findFirst({
          where: { officialRef: `CORR-${run}`, reason: "AMOUNT_CORRECTION" },
        }),
      );

      await prisma.salikFinancialPolicy.update({
        where: { companyId: eliteId },
        data: { financialEffectiveAt: new Date("2026-12-20T00:00:00.000Z") },
      });
      await ingest({
        feeds: {
          trips: {
            rows: [{ ref: `EARLY-${run}`, plate, at: "2026-12-16T14:00:00+04:00", place: "G", amount: 420 }],
          },
        },
      });
      const early = await prisma.salikCanonicalEvent.findFirstOrThrow({
        where: { officialRef: `EARLY-${run}` },
      });
      assert.equal(early.eligibility, "BEFORE_EFFECTIVE");
    });

    test("serializes concurrent imports, recovers a started run, and blocks legacy PULL_SALIK ingest", async () => {
      const ref = `CONC-${run}`;
      const feeds = {
        trips: {
          rows: [{ ref, plate, at: "2026-12-16T16:00:00+04:00", place: "G", amount: 420 }],
        },
      };
      await Promise.all([ingest({ feeds }), ingest({ feeds })]);
      assert.equal(
        await prisma.salikCanonicalEvent.count({ where: { accountId: eliteAccountId, officialRef: ref } }),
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
      const recovered = await ingest({
        runId: crashRun,
        feeds: {
          trips: {
            rows: [{ ref: `CRASH-${run}`, plate, at: "2026-12-16T17:00:00+04:00", place: "G", amount: 420 }],
          },
        },
      });
      assert.equal(recovered.skipped, false);
      assert.equal(
        (await prisma.salikIngestRun.findUniqueOrThrow({ where: { runId: crashRun } })).status,
        "COMPLETED",
      );

      const before = await financialCounts();
      const fines = createTarsFinesIngestService(app);
      const blocked = await fines.ingestObservations({
        companyId: eliteId,
        portal: "SALIK",
        syncKind: "SALIK",
        observations: [
          {
            sourceKey: "SALIK",
            authoritative: true,
            eventType: "SALIK_TOLL",
            externalEventId: `legacy-${run}`,
            vehicleId,
            occurredAt: new Date("2026-12-16T18:00:00.000Z"),
            amount: 420,
            currency: "AED",
          },
        ],
      });
      assert.equal(blocked.created, 0);
      assert.deepEqual(await financialCounts(), before);
      assert.equal(uniqueAccountId.length > 0, true);

      const contractB = await prisma.contract.findFirstOrThrow({
        where: { contractNumber: `SALIK-${run}-B` },
      });
      await prisma.contract.update({
        where: { id: contractB.id },
        data: { status: "REVIEW" },
      });
      await prisma.contractCarIn.create({
        data: {
          contractId: contractB.id,
          occurredAt: new Date("2026-12-17T06:00:00.000Z"),
          mileageIn: 80,
          fuelIn: "1/2",
        },
      });
      const { attachPendingRoadLiabilitiesForReconciliationInTx } = await import(
        "src/modules/road-liabilities/road-liability-reconciliation-auto-attach"
      );
      await prisma.$transaction((tx) =>
        attachPendingRoadLiabilitiesForReconciliationInTx(tx, contractB.id, userId),
      );
      assert.deepEqual(await financialCounts(), before);
    });

    test("recovers a persisted snapshot whose ingest never completed", async () => {
      const runId = randomUUID();
      const ref = `RECOVER-${run}`;
      const checkedAt = new Date().toISOString();
      await prisma.salikAccountRead.upsert({
        where: { accountId: eliteAccountId },
        update: {
          grantKey: "recover",
          dryRun: false,
          slot: 1,
          runId,
          worker: "recover-worker",
          expiresAt: new Date(Date.now() + 60_000),
          status: "OK",
          snapshot: {
            feeds: {
              trips: {
                rows: [{ ref, plate, at: "2026-12-16T19:00:00+04:00", place: "G", amount: 630 }],
                checked: checkedAt,
              },
            },
            meta: { lastSuccessAt: checkedAt },
          },
        },
        create: {
          accountId: eliteAccountId,
          grantKey: "recover",
          dryRun: false,
          slot: 1,
          runId,
          worker: "recover-worker",
          expiresAt: new Date(Date.now() + 60_000),
          status: "OK",
          snapshot: {
            feeds: {
              trips: {
                rows: [{ ref, plate, at: "2026-12-16T19:00:00+04:00", place: "G", amount: 630 }],
                checked: checkedAt,
              },
            },
            meta: { lastSuccessAt: checkedAt },
          },
        },
      });
      const recovered = await recoverUnfinishedSalikIngest(app);
      assert.ok(recovered.recovered >= 1);
      assert.equal(
        await prisma.salikCanonicalEvent.count({
          where: { accountId: eliteAccountId, officialRef: ref },
        }),
        1,
      );
      const again = await recoverUnfinishedSalikIngest(app);
      assert.equal(
        await prisma.salikCanonicalEvent.count({
          where: { accountId: eliteAccountId, officialRef: ref },
        }),
        1,
      );
      assert.equal(again.recovered, 0);
    });
  });
}
