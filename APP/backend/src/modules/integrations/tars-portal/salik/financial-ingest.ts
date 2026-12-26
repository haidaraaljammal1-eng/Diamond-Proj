import type { FastifyInstance } from "fastify";
import type { Prisma, SalikCanonicalKind, SalikFinancialFeed } from "@prisma/client";
import { withTransaction } from "src/lib/db/transaction";
import { acquireAdvisoryLock } from "src/lib/db/advisory-lock";
import { attributeCustodyWindows } from "src/modules/road-liabilities/matching/contract-attribution.service";
import { parsePortalPlate, plateMatchKey } from "src/modules/integrations/tars-portal/plate";
import { buildIngestionFingerprint } from "src/modules/road-liabilities/road-liability.fingerprint";
import { normalizeRoadAmountFils } from "src/modules/money/fils";
import type { RecordRow, Snapshot } from "./read-model";
import { evaluateFreshFeeds, salikFinancialIngestEnabled, type FinancialFeed } from "./feed-gate";
import { resolveSalikEligibility } from "./eligibility";
import { canonicalKindForFeed, salikIdentityKey, salikObservationEventId } from "./identity";
import { parseSalikOccurrence } from "./occurred-at";
import { attachEligibleSalikEvents } from "./financial-attach";

const SOURCE_KEY = "SALIK_MONITOR";

export type SalikFinancialIngestInput = {
  accountId: string;
  companyId: number;
  grantAccount: string;
  bodyAccount: string;
  runId: string;
  dryRun: boolean;
  failed: boolean;
  fresh: Snapshot;
  now?: Date;
};

type VehicleRow = { id: number; plateNumber: string | null; companyId: number };
type CustodyRow = {
  id: string;
  vehicleId: number;
  companyId: number;
  carOutAt: Date;
  carInAt: Date | null;
};
type CollisionIndex = {
  gps: Array<{ vehicleId: number | null; type: string; occurredAt: Date }>;
  manual: Array<{ vehicleId: number | null; occurredAt: Date }>;
  tars: Array<{ vehicleId: number | null; externalReference: string | null }>;
};

function near(left: Date, right: Date): boolean {
  return Math.abs(left.getTime() - right.getTime()) <= 120_000;
}

function feedEnum(feed: FinancialFeed): SalikFinancialFeed {
  if (feed === "trips") return "TRIPS";
  if (feed === "pending") return "PENDING";
  return "PARKING";
}

function matchCompanyVehicle(
  plate: string,
  vehicles: VehicleRow[],
): { vehicleId: number | null; ambiguous: boolean; normalized: string | null } {
  const parsed = parsePortalPlate(plate);
  const normalized = parsed.canonical[0] ?? plate.trim();
  if (parsed.confidence === "NONE") {
    return { vehicleId: null, ambiguous: false, normalized };
  }
  const matches = vehicles.filter((vehicle) => {
    if (!vehicle.plateNumber) return false;
    if (parsed.confidence === "NUMBER_ONLY" && parsed.number) {
      return parsePortalPlate(vehicle.plateNumber).number === parsed.number;
    }
    return plateMatchKey(vehicle.plateNumber) === parsed.key;
  });
  if (matches.length > 1) return { vehicleId: null, ambiguous: true, normalized };
  if (matches.length === 1) {
    return { vehicleId: matches[0]!.id, ambiguous: false, normalized: matches[0]!.plateNumber };
  }
  return { vehicleId: null, ambiguous: false, normalized };
}

function parkingSpansMultipleRenters(
  windows: CustodyRow[],
  start: Date,
  end: Date | null,
): boolean {
  if (!end) return false;
  const startMatch = attributeCustodyWindows(
    windows.map((row) => ({ contractId: row.id, carOutAt: row.carOutAt, carInAt: row.carInAt })),
    start,
  );
  const endMatch = attributeCustodyWindows(
    windows.map((row) => ({ contractId: row.id, carOutAt: row.carOutAt, carInAt: row.carInAt })),
    new Date(end.getTime() - 1),
  );
  return (
    startMatch.status === "MATCHED" &&
    endMatch.status === "MATCHED" &&
    startMatch.contractId !== endMatch.contractId
  );
}

function custodyCoversPeriod(
  window: CustodyRow,
  periodStart: Date,
  periodEnd: Date,
): boolean {
  if (window.carOutAt.getTime() > periodStart.getTime()) return false;
  if (window.carInAt && window.carInAt.getTime() < periodEnd.getTime()) return false;
  return true;
}

function attributeDateOnlyPeriod(
  windows: CustodyRow[],
  periodStart: Date,
  periodEnd: Date,
): { status: "MATCHED" | "AMBIGUOUS" | "UNMATCHED"; contractId: string | null } {
  const covering = windows.filter((window) => custodyCoversPeriod(window, periodStart, periodEnd));
  if (covering.length === 1) return { status: "MATCHED", contractId: covering[0]!.id };
  if (covering.length > 1) return { status: "AMBIGUOUS", contractId: null };
  return { status: "UNMATCHED", contractId: null };
}

export async function ingestVerifiedSalikSnapshot(
  app: FastifyInstance,
  input: SalikFinancialIngestInput,
): Promise<{
  skipped: boolean;
  reason?: string;
  created: number;
  updated: number;
  exceptions: number;
}> {
  if (!salikFinancialIngestEnabled()) {
    return { skipped: true, reason: "DISABLED", created: 0, updated: 0, exceptions: 0 };
  }

  const gate = evaluateFreshFeeds({
    fresh: input.fresh,
    dryRun: input.dryRun,
    failed: input.failed,
    accountMatched: input.grantAccount === input.bodyAccount,
    companyMatched: true,
    now: input.now,
  });

  const ingested = await withTransaction(app.prisma, async (tx) => {
    await acquireAdvisoryLock(tx, "salik.financial.ingest", input.accountId);

    const existingRun = await tx.salikIngestRun.findUnique({ where: { runId: input.runId } });
    if (existingRun?.status === "COMPLETED" || existingRun?.status === "REJECTED") {
      return {
        skipped: existingRun.status === "REJECTED",
        reason: existingRun.status === "REJECTED" ? "REJECTED" : "DUPLICATE_RUN",
        created: existingRun.createdCount,
        updated: existingRun.updatedCount,
        exceptions: existingRun.exceptionCount,
      };
    }

    if (gate.rejectBatch) {
      await tx.salikIngestRun.upsert({
        where: { runId: input.runId },
        create: {
          accountId: input.accountId,
          companyId: input.companyId,
          runId: input.runId,
          status: "REJECTED",
          dryRun: input.dryRun,
          ingestedFeeds: [],
          skippedFeeds: [gate.rejectBatch],
          completedAt: new Date(),
        },
        update: { status: "REJECTED", completedAt: new Date() },
      });
      return { skipped: true, reason: gate.rejectBatch, created: 0, updated: 0, exceptions: 0 };
    }

    const account = await tx.tarsPortalAccount.findUnique({
      where: { id: input.accountId },
      select: { companyId: true, portal: true },
    });
    if (!account || account.companyId !== input.companyId || account.portal !== "SALIK") {
      await tx.salikIngestRun.upsert({
        where: { runId: input.runId },
        create: {
          accountId: input.accountId,
          companyId: input.companyId,
          runId: input.runId,
          status: "REJECTED",
          dryRun: input.dryRun,
          ingestedFeeds: [],
          skippedFeeds: ["COMPANY_MISMATCH"],
          completedAt: new Date(),
        },
        update: { status: "REJECTED", completedAt: new Date() },
      });
      return { skipped: true, reason: "COMPANY_MISMATCH", created: 0, updated: 0, exceptions: 0 };
    }

    await tx.salikIngestRun.upsert({
      where: { runId: input.runId },
      create: {
        accountId: input.accountId,
        companyId: input.companyId,
        runId: input.runId,
        status: "STARTED",
        dryRun: false,
        ingestedFeeds: [],
        skippedFeeds: [],
      },
      update: { status: "STARTED" },
    });

    const policy = await tx.salikFinancialPolicy.findUnique({
      where: { companyId: input.companyId },
    });
    const vehicles = await tx.vehicle.findMany({
      where: { companyId: input.companyId, plateNumber: { not: null } },
      select: { id: true, plateNumber: true, companyId: true },
    });
    const vehicleIds = vehicles.map((row) => row.id);
    const contracts = vehicleIds.length
      ? await tx.contract.findMany({
          where: { vehicleId: { in: vehicleIds }, carOut: { isNot: null } },
          select: {
            id: true,
            vehicleId: true,
            companyId: true,
            carOut: { select: { occurredAt: true } },
            carIn: { select: { occurredAt: true } },
          },
        })
      : [];
    const custodyByVehicle = new Map<number, CustodyRow[]>();
    for (const contract of contracts) {
      if (!contract.carOut || contract.vehicleId == null) continue;
      const list = custodyByVehicle.get(contract.vehicleId) ?? [];
      list.push({
        id: contract.id,
        vehicleId: contract.vehicleId,
        companyId: contract.companyId,
        carOutAt: contract.carOut.occurredAt,
        carInAt: contract.carIn?.occurredAt ?? null,
      });
      custodyByVehicle.set(contract.vehicleId, list);
    }

    const collisions: CollisionIndex = vehicleIds.length
      ? {
          gps: await tx.roadLiability.findMany({
            where: {
              vehicleId: { in: vehicleIds },
              confirmationStatus: "PENDING_CONFIRMATION",
              type: { in: ["SALIK_TOLL", "SALIK_PARKING"] },
            },
            select: { vehicleId: true, type: true, occurredAt: true },
          }),
          manual: await tx.roadLiability.findMany({
            where: {
              vehicleId: { in: vehicleIds },
              staffEnteredByUserId: { not: null },
            },
            select: { vehicleId: true, occurredAt: true },
          }),
          tars: await tx.roadLiabilityObservation.findMany({
            where: {
              sourceKey: { in: ["TARS", "SALIK"] },
              vehicleId: { in: vehicleIds },
              externalReference: {
                in: gate.decisions.flatMap((decision) =>
                  decision.ingest ? decision.rows.map((row) => row.ref.trim()).filter(Boolean) : [],
                ),
              },
            },
            select: { vehicleId: true, externalReference: true },
          }),
        }
      : { gps: [], manual: [], tars: [] };

    let created = 0;
    let updated = 0;
    let exceptions = 0;
    const ingestedFeeds: string[] = [];
    const skippedFeeds: string[] = [];

    const writeException = async (
      reason: string,
      feed: SalikFinancialFeed | null,
      officialRef: string | null,
      canonicalEventId?: string,
    ) => {
      await tx.salikIngestException.create({
        data: {
          companyId: input.companyId,
          accountId: input.accountId,
          canonicalEventId: canonicalEventId ?? null,
          reason,
          feed,
          officialRef,
        },
      });
      exceptions += 1;
    };

    for (const decision of gate.decisions) {
      if (!decision.ingest) {
        skippedFeeds.push(`${decision.feed}:${decision.reason}`);
        continue;
      }
      ingestedFeeds.push(decision.feed);
      const feed = feedEnum(decision.feed);
      const kind = canonicalKindForFeed(feed);

      if (feed === "PENDING") {
        const currentRefs = new Set(decision.rows.map((row) => row.ref.trim()));
        const priorPending = await tx.salikCanonicalEvent.findMany({
          where: { accountId: input.accountId, kind: "TOLL", pendingSeen: true, postedSeen: false },
          select: { id: true, officialRef: true },
        });
        for (const prior of priorPending) {
          if (!currentRefs.has(prior.officialRef)) {
            const already = await tx.salikIngestException.findFirst({
              where: { canonicalEventId: prior.id, reason: "PENDING_DISAPPEARED" },
              select: { id: true },
            });
            if (!already) {
              await writeException("PENDING_DISAPPEARED", "PENDING", prior.officialRef, prior.id);
            }
          }
        }
      }

      for (const row of decision.rows) {
        const outcome = await ingestRow(tx, {
          row,
          feed,
          kind,
          checkedAt: decision.checkedAt,
          input,
          vehicles,
          custodyByVehicle,
          financialEffectiveAt: policy?.financialEffectiveAt ?? null,
          collisions,
          writeException,
        });
        if (outcome === "created") created += 1;
        if (outcome === "updated") updated += 1;
      }

      await tx.salikImportCursor.upsert({
        where: { accountId_feed: { accountId: input.accountId, feed } },
        create: {
          accountId: input.accountId,
          feed,
          lastSuccessfulRunId: input.runId,
          lastCheckedAt: decision.checkedAt,
        },
        update: {
          lastSuccessfulRunId: input.runId,
          lastCheckedAt: decision.checkedAt,
        },
      });
    }

    if (ingestedFeeds.includes("trips") || ingestedFeeds.includes("pending")) {
      await flagUnresolvedCrossFeedIdentity(tx, {
        financialEffectiveAt: policy?.financialEffectiveAt ?? null,
        accountId: input.accountId,
        writeException,
      });
    }

    await tx.salikIngestRun.update({
      where: { runId: input.runId },
      data: {
        status: "COMPLETED",
        ingestedFeeds,
        skippedFeeds,
        createdCount: created,
        updatedCount: updated,
        exceptionCount: exceptions,
        completedAt: new Date(),
      },
    });

    return { skipped: false, created, updated, exceptions };
  });
  if (!ingested.skipped) {
    await attachEligibleSalikEvents(app, {
      accountId: input.accountId,
      companyId: input.companyId,
    });
  }
  return ingested;
}

async function ingestRow(
  tx: Prisma.TransactionClient,
  args: {
    row: RecordRow;
    feed: SalikFinancialFeed;
    kind: SalikCanonicalKind;
    checkedAt: Date;
    input: SalikFinancialIngestInput;
    vehicles: VehicleRow[];
    custodyByVehicle: Map<number, CustodyRow[]>;
    financialEffectiveAt: Date | null;
    collisions: CollisionIndex;
    writeException: (
      reason: string,
      feed: SalikFinancialFeed | null,
      officialRef: string | null,
      canonicalEventId?: string,
    ) => Promise<void>;
  },
): Promise<"created" | "updated" | "skipped"> {
  const officialRef = args.row.ref.trim();
  if (!officialRef) {
    await args.writeException("IDENTITY_UNRESOLVED", args.feed, null);
    return "skipped";
  }

  const occurrence = parseSalikOccurrence(args.row.entryAt ?? args.row.at);
  const occurredEnd = parseSalikOccurrence(args.row.exitAt ?? null);
  const occurredAt = occurrence?.occurredAt ?? null;
  const occurredEndAt =
    occurredEnd?.precision === "TIMESTAMP"
      ? occurredEnd.occurredAt
      : occurrence?.precision === "DATE_ONLY"
        ? occurrence.periodEnd
        : null;
  if (!occurredAt || !occurrence) {
    await args.writeException("TIMESTAMP_UNRESOLVED", args.feed, officialRef);
    return "skipped";
  }

  const rawAmount = (args.row as { amount?: number | null }).amount;
  const amountFils =
    rawAmount === undefined || rawAmount === null ? null : normalizeRoadAmountFils(rawAmount);
  if (rawAmount !== undefined && rawAmount !== null && amountFils == null) {
    await args.writeException("AMOUNT_INVALID", args.feed, officialRef);
    return "skipped";
  }

  const identityKey = salikIdentityKey({
    companyId: args.input.companyId,
    accountId: args.input.accountId,
    kind: args.kind,
    officialRef,
  });

  const vehicleMatch = matchCompanyVehicle(args.row.plate, args.vehicles);
  const windows = vehicleMatch.vehicleId
    ? (args.custodyByVehicle.get(vehicleMatch.vehicleId) ?? []).filter(
        (window) => window.companyId === args.input.companyId,
      )
    : [];
  const dateOnlyParking = args.kind === "PARKING" && occurrence.precision === "DATE_ONLY" && !args.row.entryAt;
  const custody = dateOnlyParking
    ? attributeDateOnlyPeriod(windows, occurrence.periodStart, occurrence.periodEnd)
    : attributeCustodyWindows(
        windows.map((window) => ({
          contractId: window.id,
          carOutAt: window.carOutAt,
          carInAt: window.carInAt,
        })),
        occurredAt,
      );

  let reviewRequired = false;
  if (vehicleMatch.ambiguous) reviewRequired = true;
  if (!vehicleMatch.vehicleId) reviewRequired = true;
  if (custody.status !== "MATCHED") reviewRequired = true;
  if (
    args.kind === "PARKING" &&
    parkingSpansMultipleRenters(
      windows,
      occurrence.precision === "TIMESTAMP" ? occurredAt : occurrence.periodStart,
      occurredEndAt,
    )
  ) {
    reviewRequired = true;
  }
  if (dateOnlyParking && custody.status !== "MATCHED") {
    reviewRequired = true;
  }

  const existing = await tx.salikCanonicalEvent.findUnique({ where: { identityKey } });
  if (existing && existing.amountFils != null && amountFils != null && existing.amountFils !== amountFils) {
    await args.writeException("AMOUNT_CORRECTION", args.feed, officialRef, existing.id);
    reviewRequired = true;
  }

  if (vehicleMatch.vehicleId && occurredAt) {
    const expectedType = args.kind === "PARKING" ? "SALIK_PARKING" : "SALIK_TOLL";
    const gps = args.collisions.gps.some(
      (row) =>
        row.vehicleId === vehicleMatch.vehicleId &&
        row.type === expectedType &&
        near(row.occurredAt, occurredAt),
    );
    if (gps) {
      await args.writeException("COLLISION_GPS", args.feed, officialRef, existing?.id);
      reviewRequired = true;
    }
    const manual = args.collisions.manual.some(
      (row) => row.vehicleId === vehicleMatch.vehicleId && near(row.occurredAt, occurredAt),
    );
    if (manual) {
      await args.writeException("COLLISION_MANUAL", args.feed, officialRef, existing?.id);
      reviewRequired = true;
    }
    const tars = args.collisions.tars.some(
      (row) =>
        row.vehicleId === vehicleMatch.vehicleId && row.externalReference === officialRef,
    );
    if (tars) {
      await args.writeException("COLLISION_TARS", args.feed, officialRef, existing?.id);
      reviewRequired = true;
    }
  }

  const eligibility = resolveSalikEligibility({
    amountFils: existing?.amountFils ?? amountFils,
    occurredAt,
    financialEffectiveAt: args.financialEffectiveAt,
    reviewRequired,
  });

  const attributionStatus = vehicleMatch.ambiguous
    ? "AMBIGUOUS"
    : custody.status === "MATCHED" && vehicleMatch.vehicleId
      ? "MATCHED"
      : custody.status === "AMBIGUOUS"
        ? "AMBIGUOUS"
        : "UNMATCHED";
  const attributedContractId =
    attributionStatus === "MATCHED" && custody.status === "MATCHED" ? custody.contractId : null;

  let observationId = existing?.observationId ?? null;
  if (!observationId) {
    const externalEventId = salikObservationEventId({
      accountId: args.input.accountId,
      kind: args.kind,
      officialRef,
    });
    const fingerprint = buildIngestionFingerprint({
      sourceKey: SOURCE_KEY,
      eventType: args.kind === "PARKING" ? "SALIK_PARKING" : "SALIK_TOLL",
      externalEventId,
      vehicleId: vehicleMatch.vehicleId,
      plateNumberNormalized: vehicleMatch.normalized,
      externalReference: officialRef,
      occurredAt,
      amount: amountFils,
    });
    const observation = await tx.roadLiabilityObservation.upsert({
      where: { sourceKey_externalEventId: { sourceKey: SOURCE_KEY, externalEventId } },
      create: {
        sourceKey: SOURCE_KEY,
        authoritative: true,
        externalEventId,
        ingestionFingerprint: fingerprint,
        eventType: args.kind === "PARKING" ? "SALIK_PARKING" : "SALIK_TOLL",
        vehicleId: vehicleMatch.vehicleId,
        plateNumberNormalized: vehicleMatch.normalized,
        occurredAt,
        amount: amountFils,
        currency: amountFils == null ? null : "AED",
        externalReference: officialRef,
        locationLabel: args.row.place,
        liabilityId: null,
        receivedAt: args.checkedAt,
      },
      update: {},
    });
    observationId = observation.id;
  }

  const data = {
    occurredAt: existing?.occurredAt ?? occurredAt,
    occurredEndAt: occurredEndAt ?? existing?.occurredEndAt ?? null,
    amountFils: existing?.amountFils ?? amountFils,
    officePaidFils: args.row.paid ?? existing?.officePaidFils ?? null,
    officeDueFils: args.row.due ?? existing?.officeDueFils ?? null,
    plateNumberNormalized: vehicleMatch.normalized,
    vehicleId: vehicleMatch.vehicleId,
    attributionStatus,
    attributedContractId,
    eligibility,
    pendingSeen: existing?.pendingSeen || args.feed === "PENDING",
    postedSeen: existing?.postedSeen || args.feed === "TRIPS" || args.feed === "PARKING",
    lastFeed: args.feed,
    observationId,
    occurrencePrecision: occurrence.precision,
  };

  const event = existing
    ? await tx.salikCanonicalEvent.update({ where: { id: existing.id }, data })
    : await tx.salikCanonicalEvent.create({
        data: {
          companyId: args.input.companyId,
          accountId: args.input.accountId,
          kind: args.kind,
          officialRef,
          identityKey,
          ...data,
        },
      });

  await tx.salikFeedAppearance.upsert({
    where: {
      accountId_feed_officialRef_runId: {
        accountId: args.input.accountId,
        feed: args.feed,
        officialRef,
        runId: args.input.runId,
      },
    },
    create: {
      canonicalEventId: event.id,
      companyId: args.input.companyId,
      accountId: args.input.accountId,
      feed: args.feed,
      officialRef,
      runId: args.input.runId,
      checkedAt: args.checkedAt,
      amountFils,
      dueFils: args.row.due ?? null,
      paidFils: args.row.paid ?? null,
      occurredAt,
      plateNumber: args.row.plate,
    },
    update: {},
  });

  if (vehicleMatch.ambiguous) {
    await args.writeException("PLATE_AMBIGUOUS", args.feed, officialRef, event.id);
  } else if (!vehicleMatch.vehicleId) {
    await args.writeException("PLATE_UNMATCHED", args.feed, officialRef, event.id);
  } else if (custody.status === "AMBIGUOUS") {
    await args.writeException("CUSTODY_AMBIGUOUS", args.feed, officialRef, event.id);
  } else if (custody.status === "UNMATCHED") {
    await args.writeException("CUSTODY_UNMATCHED", args.feed, officialRef, event.id);
  }
  if (
    args.kind === "PARKING" &&
    parkingSpansMultipleRenters(
      windows,
      occurrence.precision === "TIMESTAMP" ? occurredAt : occurrence.periodStart,
      occurredEndAt,
    )
  ) {
    await args.writeException("PARKING_MULTI_RENTER", args.feed, officialRef, event.id);
  }
  if (dateOnlyParking && custody.status !== "MATCHED") {
    await args.writeException("PARKING_DATE_ONLY_UNRESOLVED", args.feed, officialRef, event.id);
  }

  return existing ? "updated" : "created";
}

async function flagUnresolvedCrossFeedIdentity(
  tx: Prisma.TransactionClient,
  args: {
    accountId: string;
    financialEffectiveAt: Date | null;
    writeException: (
      reason: string,
      feed: SalikFinancialFeed | null,
      officialRef: string | null,
      canonicalEventId?: string,
    ) => Promise<void>;
  },
): Promise<void> {
  const pendingOnly = await tx.salikCanonicalEvent.findMany({
    where: {
      accountId: args.accountId,
      kind: "TOLL",
      pendingSeen: true,
      postedSeen: false,
    },
  });
  if (!pendingOnly.length) return;

  const candidates = pendingOnly;

  const postedOnly = await tx.salikCanonicalEvent.findMany({
    where: {
      accountId: args.accountId,
      kind: "TOLL",
      postedSeen: true,
      pendingSeen: false,
    },
  });

  const markReview = async (event: (typeof pendingOnly)[number], feed: SalikFinancialFeed) => {
    const already = await tx.salikIngestException.findFirst({
      where: { canonicalEventId: event.id, reason: "CROSS_FEED_IDENTITY_UNRESOLVED" },
      select: { id: true },
    });
    if (!already) {
      await args.writeException(
        "CROSS_FEED_IDENTITY_UNRESOLVED",
        feed,
        event.officialRef,
        event.id,
      );
    }
    await tx.salikCanonicalEvent.update({
      where: { id: event.id },
      data: {
        eligibility: resolveSalikEligibility({
          amountFils: event.amountFils,
          occurredAt: event.occurredAt,
          financialEffectiveAt: args.financialEffectiveAt,
          reviewRequired: true,
        }),
      },
    });
  };

  for (const pending of candidates) {
    const matches = postedOnly.filter(
      (posted) =>
        posted.officialRef !== pending.officialRef &&
        posted.plateNumberNormalized === pending.plateNumberNormalized &&
        near(posted.occurredAt, pending.occurredAt),
    );
    if (!matches.length) continue;
    await markReview(pending, "PENDING");
    for (const posted of matches) {
      await markReview(posted, "TRIPS");
    }
  }
}

/**
 * Re-ingest a persisted successful snapshot when finish stored the read and
 * then crashed before canonical ingest completed. Uses the original success
 * time so delayed recovery is not rejected as STALE.
 */
export async function recoverUnfinishedSalikIngest(
  app: FastifyInstance,
): Promise<{ recovered: number }> {
  if (!salikFinancialIngestEnabled()) return { recovered: 0 };

  const reads = await app.prisma.salikAccountRead.findMany({
    where: {
      dryRun: false,
      status: { in: ["OK", "PARTIAL"] },
    },
    include: { account: { select: { companyId: true, portal: true, loginUsername: true } } },
  });

  let recovered = 0;
  for (const read of reads) {
    if (read.account.portal !== "SALIK") continue;
    const existing = await app.prisma.salikIngestRun.findUnique({
      where: { runId: read.runId },
      select: { status: true },
    });
    if (existing?.status === "COMPLETED" || existing?.status === "REJECTED") continue;

    const snapshot = (read.snapshot ?? { feeds: {} }) as Snapshot;
    const successAt = snapshot.meta?.lastSuccessAt
      ? new Date(snapshot.meta.lastSuccessAt)
      : read.updatedAt;
    const accountKey = read.account.loginUsername?.trim() || read.accountId;
    try {
      const outcome = await ingestVerifiedSalikSnapshot(app, {
        accountId: read.accountId,
        companyId: read.account.companyId,
        grantAccount: accountKey,
        bodyAccount: accountKey,
        runId: read.runId,
        dryRun: false,
        failed: false,
        fresh: snapshot,
        now: Number.isFinite(successAt.getTime()) ? successAt : read.updatedAt,
      });
      if (!outcome.skipped) recovered += 1;
    } catch (error) {
      app.log.warn({ err: error, runId: read.runId }, "salik financial ingest recovery failed");
    }
  }
  return { recovered };
}
