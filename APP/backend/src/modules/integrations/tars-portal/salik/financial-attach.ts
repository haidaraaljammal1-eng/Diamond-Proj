import type { FastifyInstance } from "fastify";
import type { ContractStatus, Prisma, RoadLiabilityType } from "@prisma/client";
import { withTransaction } from "src/lib/db/transaction";
import { acquireAdvisoryLock, acquireAdvisoryLocks } from "src/lib/db/advisory-lock";
import { writeOutboxEvent } from "src/lib/db/outbox";
import {
  CONTRACT_RECONCILE_LOCK_NS,
  ROAD_LIABILITY_CHARGE_LOCK_NS,
  VEHICLE_RENTAL_LOCK_NS,
} from "src/modules/contracts/contracts.constants";
import { deriveCustomerChargeAdjustment } from "src/modules/contracts/contracts-road-liability-charge";
import { persistRoadLiabilityCustomerChargeInTx } from "src/modules/road-liabilities/road-liability-customer-charge.persist";
import { deriveCollectionStatus } from "src/modules/road-liabilities/road-liability.mapper";
import {
  AUTHORITATIVE_PREDICTION_MATCH_MS,
  ROAD_LIABILITY_OUTBOX_AGGREGATE,
  ROAD_LIABILITY_OUTBOX_EVENT,
  ROAD_LIABILITY_RECEIVED_OUTBOX_EVENT,
} from "src/modules/road-liabilities/road-liability.constants";
import { registerProviderAuthoritativeReference } from "src/modules/road-liabilities/road-charge-reference.service";
import { roadLiabilityTypeToChargeCategory } from "src/modules/road-liabilities/road-charge-reference.normalize";
import { salikFinancialAttachEnabled } from "./feed-gate";

const ATTACH_BATCH = 50;
const BLOCKING_REASONS = [
  "CROSS_FEED_IDENTITY_UNRESOLVED",
  "COLLISION_MANUAL",
  "COLLISION_TARS",
  "AMOUNT_CORRECTION",
  "PLATE_AMBIGUOUS",
  "PLATE_UNMATCHED",
  "CUSTODY_AMBIGUOUS",
  "CUSTODY_UNMATCHED",
  "PARKING_MULTI_RENTER",
  "PARKING_DATE_ONLY_UNRESOLVED",
  "IDENTITY_UNRESOLVED",
  "TIMESTAMP_UNRESOLVED",
  "AMOUNT_INVALID",
] as const;

const IN_FLIGHT_PAYMENT = ["PENDING", "PROCESSING"] as const;

export async function attachEligibleSalikEvents(
  app: FastifyInstance,
  input: { accountId?: string; companyId?: number; limit?: number } = {},
): Promise<{ attached: number; skipped: number; blocked: number }> {
  if (!salikFinancialAttachEnabled()) {
    return { attached: 0, skipped: 0, blocked: 0 };
  }

  const limit = input.limit ?? ATTACH_BATCH;
  const recoveryReserve = Math.min(10, Math.max(0, limit - 1));
  const events: Array<{ id: string }> = [];
  const scope = {
    ...(input.accountId ? { accountId: input.accountId } : {}),
    ...(input.companyId ? { companyId: input.companyId } : {}),
  };
  const unattached = await app.prisma.salikCanonicalEvent.findMany({
    where: { attachStatus: "UNATTACHED", ...scope },
    orderBy: { occurredAt: "asc" },
    take: Math.max(1, limit - recoveryReserve),
    select: { id: true },
  });
  events.push(...unattached);
  for (const attachStatus of ["DEFERRED", "BLOCKED"] as const) {
    if (events.length >= limit) break;
    const batch = await app.prisma.salikCanonicalEvent.findMany({
      where: { attachStatus, ...scope },
      orderBy: attachStatus === "BLOCKED" ? { updatedAt: "asc" } : { occurredAt: "asc" },
      take: limit - events.length,
      select: { id: true },
    });
    events.push(...batch);
  }
  if (events.length < limit) {
    const seen = new Set(events.map((row) => row.id));
    const extra = await app.prisma.salikCanonicalEvent.findMany({
      where: { attachStatus: "UNATTACHED", ...scope },
      orderBy: { occurredAt: "asc" },
      take: limit,
      select: { id: true },
    });
    for (const row of extra) {
      if (events.length >= limit) break;
      if (!seen.has(row.id)) events.push(row);
    }
  }

  let attached = 0;
  let skipped = 0;
  let blocked = 0;
  for (const event of events) {
    try {
      const outcome = await attachOneSalikEvent(app, event.id);
      if (outcome === "attached") attached += 1;
      else if (outcome === "blocked") blocked += 1;
      else skipped += 1;
    } catch (error) {
      app.log.warn({ err: error, eventId: event.id }, "salik financial attach failed");
      skipped += 1;
    }
    if (events.length > 0) {
      await app.prisma.salikCanonicalEvent.updateMany({
        where: { id: event.id, attachStatus: "BLOCKED" },
        data: { updatedAt: new Date() },
      });
    }
  }
  return { attached, skipped, blocked };
}

export async function retrySalikCanonicalAttach(
  app: FastifyInstance,
  eventId: string,
): Promise<"attached" | "skipped" | "blocked" | "disabled"> {
  if (!salikFinancialAttachEnabled()) return "disabled";
  return attachOneSalikEvent(app, eventId);
}

async function attachOneSalikEvent(
  app: FastifyInstance,
  eventId: string,
): Promise<"attached" | "skipped" | "blocked"> {
  return withTransaction(app.prisma, async (tx) => {
    const preview = await tx.salikCanonicalEvent.findUnique({ where: { id: eventId } });
    if (!preview) return "skipped";
    await acquireAdvisoryLock(tx, "salik.financial.attach", preview.accountId);

    const event = await tx.salikCanonicalEvent.findUnique({ where: { id: eventId } });
    if (!event) return "skipped";
    if (event.attachStatus === "ATTACHED" && event.liabilityId) return "skipped";
    if (event.attachStatus === "SKIPPED") return "skipped";

    if (event.liabilityId) {
      return retryDeferredDestination(tx, event);
    }

    const policy = await tx.salikFinancialPolicy.findUnique({
      where: { companyId: event.companyId },
    });
    if (!policy?.financialEffectiveAt) {
      return "skipped";
    }
    if (event.amountFils == null || event.amountFils <= 0) {
      await tx.salikCanonicalEvent.update({
        where: { id: event.id },
        data: { attachStatus: "SKIPPED" },
      });
      return "skipped";
    }
    if (event.occurredAt.getTime() < policy.financialEffectiveAt.getTime()) {
      await tx.salikCanonicalEvent.update({
        where: { id: event.id },
        data: { attachStatus: "SKIPPED" },
      });
      return "skipped";
    }

    const blocking = await tx.salikIngestException.findFirst({
      where: { canonicalEventId: event.id, reason: { in: [...BLOCKING_REASONS] } },
      select: { id: true },
    });
    const gpsPreview =
      event.vehicleId != null
        ? await findUniqueGpsPrediction(tx, {
            vehicleId: event.vehicleId,
            type: event.kind === "PARKING" ? "SALIK_PARKING" : "SALIK_TOLL",
            occurredAt: event.occurredAt,
          })
        : null;
    const gpsOnlyReview =
      event.eligibility === "REVIEW" &&
      Boolean(gpsPreview) &&
      event.attributionStatus === "MATCHED" &&
      Boolean(event.attributedContractId);
    if (
      blocking ||
      (event.eligibility !== "ELIGIBLE_FOR_15D" && !gpsOnlyReview) ||
      event.attributionStatus !== "MATCHED" ||
      !event.attributedContractId ||
      !event.vehicleId ||
      !event.observationId
    ) {
      await tx.salikCanonicalEvent.update({
        where: { id: event.id },
        data: { attachStatus: "BLOCKED" },
      });
      return "blocked";
    }

    const unresolvedPeer = await findUnresolvedCrossFeedPeer(tx, event);
    if (unresolvedPeer) {
      await tx.salikCanonicalEvent.update({
        where: { id: event.id },
        data: { attachStatus: "BLOCKED", eligibility: "REVIEW" },
      });
      return "blocked";
    }

    await acquireAdvisoryLocks(tx, [
      { namespace: VEHICLE_RENTAL_LOCK_NS, entityId: event.vehicleId },
      { namespace: CONTRACT_RECONCILE_LOCK_NS, entityId: event.attributedContractId },
    ]);

    const contract = await tx.contract.findUnique({
      where: { id: event.attributedContractId },
      include: {
        carIn: { select: { id: true, occurredAt: true } },
        carOut: { select: { occurredAt: true } },
        reconciliation: { select: { id: true, finalizedAt: true, settledAt: true } },
      },
    });
    if (!contract || contract.companyId !== event.companyId) {
      await tx.salikCanonicalEvent.update({
        where: { id: event.id },
        data: { attachStatus: "BLOCKED" },
      });
      return "blocked";
    }

    const type: RoadLiabilityType = event.kind === "PARKING" ? "SALIK_PARKING" : "SALIK_TOLL";
    const existingOfficial = await tx.roadLiability.findFirst({
      where: {
        vehicleId: event.vehicleId,
        type,
        authoritativeSourceKey: "SALIK_MONITOR",
        authoritativeExternalReference: event.officialRef,
      },
    });
    if (existingOfficial?.collectionStatus === "SETTLED") {
      await linkEventToLiability(tx, event, existingOfficial.id);
      await tx.salikCanonicalEvent.update({
        where: { id: event.id },
        data: { liabilityId: existingOfficial.id, attachStatus: "ATTACHED" },
      });
      return "skipped";
    }

    const gps = existingOfficial
      ? null
      : await findUniqueGpsPrediction(tx, {
          vehicleId: event.vehicleId,
          type,
          occurredAt: event.occurredAt,
        });

    const collectionStatus = deriveCollectionStatus({
      confirmationStatus: "CONFIRMED",
      attributionStatus: "MATCHED",
      attributedContractId: contract.id,
      amount: event.amountFils,
      current: existingOfficial?.collectionStatus ?? gps?.collectionStatus,
    });

    const liability = existingOfficial
      ? existingOfficial
      : gps
        ? await tx.roadLiability.update({
            where: { id: gps.id },
            data: {
              type,
              vehicleId: event.vehicleId,
              occurredAt: event.occurredAt,
              amount: event.amountFils,
              currency: "AED",
              authoritativeSourceKey: "SALIK_MONITOR",
              authoritativeExternalReference: event.officialRef,
              confirmationStatus: "CONFIRMED",
              attributionStatus: "MATCHED",
              collectionStatus,
              attributedContractId: contract.id,
              confirmedAt: new Date(),
            },
          })
        : await tx.roadLiability.create({
            data: {
              type,
              vehicleId: event.vehicleId,
              occurredAt: event.occurredAt,
              amount: event.amountFils,
              currency: "AED",
              authoritativeSourceKey: "SALIK_MONITOR",
              authoritativeExternalReference: event.officialRef,
              confirmationStatus: "CONFIRMED",
              attributionStatus: "MATCHED",
              collectionStatus,
              attributedContractId: contract.id,
              confirmedAt: new Date(),
            },
          });

    await acquireAdvisoryLock(tx, ROAD_LIABILITY_CHARGE_LOCK_NS, liability.id);
    await linkEventToLiability(tx, event, liability.id);

    const chargeCategory = roadLiabilityTypeToChargeCategory(type);
    if (chargeCategory) {
      await registerProviderAuthoritativeReference(tx, {
        chargeCategory,
        referenceNumber: event.officialRef,
        roadLiabilityId: liability.id,
      });
    }

    const destinationOutcome = await applyDestination(tx, {
      liability,
      contract,
      vehicleId: event.vehicleId,
    });
    await writeChargeableNotification(tx, liability, contract.contractNumber, event.vehicleId);
    await tx.salikCanonicalEvent.update({
      where: { id: event.id },
      data: {
        liabilityId: liability.id,
        attachStatus: destinationOutcome,
      },
    });
    return destinationOutcome === "ATTACHED" ? "attached" : "skipped";
  });
}

async function retryDeferredDestination(
  tx: Prisma.TransactionClient,
  event: {
    id: string;
    companyId: number;
    vehicleId: number | null;
    attributedContractId: string | null;
    liabilityId: string | null;
    attachStatus: string;
  },
): Promise<"attached" | "skipped" | "blocked"> {
  if (!event.liabilityId || !event.attributedContractId || !event.vehicleId) {
    return "skipped";
  }
  await acquireAdvisoryLocks(tx, [
    { namespace: VEHICLE_RENTAL_LOCK_NS, entityId: event.vehicleId },
    { namespace: CONTRACT_RECONCILE_LOCK_NS, entityId: event.attributedContractId },
  ]);
  const liability = await tx.roadLiability.findUnique({ where: { id: event.liabilityId } });
  const contract = await tx.contract.findUnique({
    where: { id: event.attributedContractId },
    include: {
      carIn: { select: { id: true, occurredAt: true } },
      carOut: { select: { occurredAt: true } },
      reconciliation: { select: { id: true, finalizedAt: true, settledAt: true } },
    },
  });
  if (!liability || !contract || contract.companyId !== event.companyId) return "skipped";
  const destinationOutcome = await applyDestination(tx, {
    liability,
    contract,
    vehicleId: event.vehicleId,
  });
  await tx.salikCanonicalEvent.update({
    where: { id: event.id },
    data: { attachStatus: destinationOutcome },
  });
  return destinationOutcome === "ATTACHED" ? "attached" : "skipped";
}

async function applyDestination(
  tx: Prisma.TransactionClient,
  input: {
    liability: {
      id: string;
      type: RoadLiabilityType;
      amount: number | null;
      attributedContractId: string | null;
      authoritativeExternalReference: string | null;
    };
    contract: {
      id: string;
      status: ContractStatus;
      contractNumber: string;
      reconciliation: { id: string; finalizedAt: Date | null; settledAt: Date | null } | null;
      carIn: { id: string } | null;
      carOut: { occurredAt: Date } | null;
    };
    vehicleId: number;
  },
): Promise<"ATTACHED" | "DEFERRED"> {
  const destination = destinationForStatus(input.contract.status);
  if (!destination) return "ATTACHED";

  const existingCharge = await tx.roadLiabilityCustomerCharge.findUnique({
    where: { roadLiabilityId: input.liability.id },
  });
  if (existingCharge) return "ATTACHED";

  if (destination === "RECONCILIATION") {
    if (
      !input.contract.carIn ||
      input.contract.reconciliation?.finalizedAt ||
      input.contract.reconciliation?.settledAt ||
      (await hasInFlightPayment(tx, input.contract.id, "RECONCILIATION"))
    ) {
      return "DEFERRED";
    }
    await persistOfficialCharge(tx, input.liability, input.contract, "RECONCILIATION");
    return "ATTACHED";
  }

  if (
    !input.contract.carOut ||
    !input.contract.carIn ||
    (await hasInFlightPayment(tx, input.contract.id, "POST_CLOSE_RECEIVABLE"))
  ) {
    return "DEFERRED";
  }
  await persistOfficialCharge(tx, input.liability, input.contract, "POST_CLOSE_RECEIVABLE");
  return "ATTACHED";
}

async function hasInFlightPayment(
  tx: Prisma.TransactionClient,
  contractId: string,
  purpose: "RECONCILIATION" | "POST_CLOSE_RECEIVABLE",
): Promise<boolean> {
  const payment = await tx.contractPayment.findFirst({
    where: {
      contractId,
      purpose,
      status: { in: [...IN_FLIGHT_PAYMENT] },
    },
    select: { id: true },
  });
  return Boolean(payment);
}

async function linkEventToLiability(
  tx: Prisma.TransactionClient,
  event: { id: string; observationId: string | null },
  liabilityId: string,
): Promise<void> {
  if (event.observationId) {
    await tx.roadLiabilityObservation.update({
      where: { id: event.observationId },
      data: { liabilityId },
    });
  }
}

function destinationForStatus(
  status: ContractStatus,
): "RECONCILIATION" | "POST_CLOSE_RECEIVABLE" | null {
  if (status === "REVIEW") return "RECONCILIATION";
  if (status === "CLOSED") return "POST_CLOSE_RECEIVABLE";
  return null;
}

async function persistOfficialCharge(
  tx: Prisma.TransactionClient,
  liability: {
    id: string;
    type: RoadLiabilityType;
    amount: number | null;
    attributedContractId: string | null;
    authoritativeExternalReference: string | null;
  },
  contract: {
    id: string;
    status: ContractStatus;
    reconciliation: { id: string; finalizedAt: Date | null } | null;
    carIn: { id: string } | null;
  },
  destination: "RECONCILIATION" | "POST_CLOSE_RECEIVABLE",
): Promise<void> {
  if (liability.amount == null || liability.amount <= 0 || !liability.attributedContractId) return;
  const existing = await tx.roadLiabilityCustomerCharge.findUnique({
    where: { roadLiabilityId: liability.id },
  });
  if (existing) return;
  const derived = deriveCustomerChargeAdjustment({
    officialAmount: liability.amount,
    customerChargeAmount: liability.amount,
  });
  if (!derived.ok) return;
  await persistRoadLiabilityCustomerChargeInTx(tx, {
    liability: {
      id: liability.id,
      type: liability.type,
      amount: liability.amount,
      attributedContractId: liability.attributedContractId,
      authoritativeExternalReference: liability.authoritativeExternalReference,
    },
    contract: {
      id: contract.id,
      status: contract.status,
      reconciliation: contract.reconciliation,
      carIn: contract.carIn,
    },
    destination,
    derived,
    adjustmentNote: null,
    actorUserId: null,
  });
}

async function findUniqueGpsPrediction(
  tx: Prisma.TransactionClient,
  input: { vehicleId: number; type: RoadLiabilityType; occurredAt: Date },
) {
  if (input.type !== "SALIK_TOLL") return null;
  const from = new Date(input.occurredAt.getTime() - AUTHORITATIVE_PREDICTION_MATCH_MS);
  const to = new Date(input.occurredAt.getTime() + AUTHORITATIVE_PREDICTION_MATCH_MS);
  const candidates = await tx.roadLiability.findMany({
    where: {
      vehicleId: input.vehicleId,
      type: "SALIK_TOLL",
      confirmationStatus: "PENDING_CONFIRMATION",
      occurredAt: { gte: from, lte: to },
    },
  });
  return candidates.length === 1 ? candidates[0]! : null;
}

async function findUnresolvedCrossFeedPeer(
  tx: Prisma.TransactionClient,
  event: {
    id: string;
    accountId: string;
    kind: string;
    officialRef: string;
    plateNumberNormalized: string | null;
    occurredAt: Date;
    pendingSeen: boolean;
    postedSeen: boolean;
    liabilityId: string | null;
  },
) {
  if (event.kind !== "TOLL" || !event.plateNumberNormalized) return null;
  const peers = await tx.salikCanonicalEvent.findMany({
    where: {
      accountId: event.accountId,
      kind: "TOLL",
      id: { not: event.id },
      officialRef: { not: event.officialRef },
      plateNumberNormalized: event.plateNumberNormalized,
      occurredAt: {
        gte: new Date(event.occurredAt.getTime() - 120_000),
        lte: new Date(event.occurredAt.getTime() + 120_000),
      },
    },
    select: { id: true, liabilityId: true, pendingSeen: true, postedSeen: true },
  });
  return (
    peers.find((peer) => {
      const pendingPostedPair =
        (event.pendingSeen && !event.postedSeen && peer.postedSeen && !peer.pendingSeen) ||
        (event.postedSeen && !event.pendingSeen && peer.pendingSeen && !peer.postedSeen);
      return pendingPostedPair;
    }) ?? null
  );
}

async function writeChargeableNotification(
  tx: Prisma.TransactionClient,
  liability: {
    id: string;
    type: RoadLiabilityType;
    amount: number | null;
    attributedContractId: string | null;
    authoritativeSourceKey: string | null;
    occurredAt: Date;
  },
  contractNumber: string,
  vehicleId: number,
): Promise<void> {
  if (!liability.attributedContractId || liability.amount == null || liability.amount <= 0) return;
  await writeOutboxEvent(tx, {
    eventType: ROAD_LIABILITY_RECEIVED_OUTBOX_EVENT,
    aggregateType: ROAD_LIABILITY_OUTBOX_AGGREGATE,
    aggregateId: liability.id,
    dedupeKey: `${ROAD_LIABILITY_RECEIVED_OUTBOX_EVENT}:${liability.id}`,
    payload: {
      liabilityId: liability.id,
      contractId: liability.attributedContractId,
      vehicleId,
      type: liability.type,
      sourceKey: liability.authoritativeSourceKey ?? "SALIK_MONITOR",
      amount: liability.amount,
      currency: "AED",
      occurredAt: liability.occurredAt.toISOString(),
    },
  });
  await writeOutboxEvent(tx, {
    eventType: ROAD_LIABILITY_OUTBOX_EVENT,
    aggregateType: ROAD_LIABILITY_OUTBOX_AGGREGATE,
    aggregateId: liability.id,
    dedupeKey: `${ROAD_LIABILITY_OUTBOX_EVENT}:${liability.id}`,
    payload: {
      liabilityId: liability.id,
      contractId: liability.attributedContractId,
      contractNumber,
      vehicleId,
      type: liability.type,
      sourceKey: liability.authoritativeSourceKey ?? "SALIK_MONITOR",
      amount: liability.amount,
      currency: "AED",
      occurredAt: liability.occurredAt.toISOString(),
      automatic: true,
    },
  });
}
