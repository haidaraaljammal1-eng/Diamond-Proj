import type { FastifyInstance } from "fastify";
import type { Prisma, RoadLiability, RoadLiabilityType } from "@prisma/client";
import { acquireAdvisoryLock } from "src/lib/db/advisory-lock";
import { isUniqueViolation } from "src/lib/db/prisma-error";
import { writeOutboxEvent } from "src/lib/db/outbox";
import { withTransaction, type Tx } from "src/lib/db/transaction";
import { paginate, parseSort } from "src/lib/http/pagination";
import {
  ROAD_LIABILITY_INGEST_LOCK_NS,
  ROAD_LIABILITY_OUTBOX_AGGREGATE,
  ROAD_LIABILITY_OUTBOX_EVENT,
  ROAD_LIABILITY_RECEIVED_OUTBOX_EVENT,
} from "src/modules/road-liabilities/road-liability.constants";
import { roadLiabilityNotFoundError } from "src/modules/road-liabilities/road-liability.errors";
import {
  buildGpsInferenceFingerprint,
  buildIngestionFingerprint,
} from "src/modules/road-liabilities/road-liability.fingerprint";
import { registerProviderAuthoritativeReference } from "src/modules/road-liabilities/road-charge-reference.service";
import { roadLiabilityTypeToChargeCategory } from "src/modules/road-liabilities/road-charge-reference.normalize";
import {
  attributionStatusFromDto,
  collectionStatusFromDto,
  COLLECTIBLE_WHERE,
  confirmationStatusFromDto,
  deriveCollectionStatus,
  isChargeableRoadLiability,
  NEEDS_ATTENTION_WHERE,
  normalizeRoadAmountFils,
  ROAD_LIABILITY_LIST_INCLUDE,
  roadLiabilityTypeFromDto,
  SETTLED_WHERE,
  toChargeable,
  toDetail,
  toListItem,
} from "src/modules/road-liabilities/road-liability.mapper";
import {
  createRtaProvider,
  createSalikProvider,
} from "src/modules/road-liabilities/road-liability.provider";
import type {
  ListRoadLiabilitiesQuery,
  RoadLiabilitySummary,
  SummaryRoadLiabilitiesQuery,
} from "src/modules/road-liabilities/road-liability.schema";
import type { NormalizedRoadObservationInput } from "src/modules/road-liabilities/road-liability.types";
import { createContractAttributionService } from "src/modules/road-liabilities/matching/contract-attribution.service";
import { createObservationMatchService } from "src/modules/road-liabilities/matching/observation-match.service";
import { createVehicleMatchService } from "src/modules/road-liabilities/matching/vehicle-match.service";

const SORTABLE = ["occurredAt", "createdAt", "amount", "type"] as const;

function fingerprintFor(input: NormalizedRoadObservationInput, extras: {
  plateNumberNormalized: string | null;
  amount: number | null;
}): string {
  if (input.sourceKey === "GPS_INFERENCE" && input.vehicleId != null && input.gateId) {
    return buildGpsInferenceFingerprint({
      vehicleId: input.vehicleId,
      gateId: input.gateId,
      occurredAt: input.occurredAt,
    });
  }
  return buildIngestionFingerprint({
    sourceKey: input.sourceKey,
    eventType: input.eventType,
    externalEventId: input.externalEventId,
    vehicleId: input.vehicleId,
    plateNumberNormalized: extras.plateNumberNormalized,
    externalVehicleRef: input.externalVehicleRef,
    gateId: input.gateId,
    externalReference: input.externalReference,
    occurredAt: input.occurredAt,
    amount: extras.amount,
  });
}

function maybeWriteRoadLiabilityReceivedOutbox(
  tx: Tx,
  liability: Pick<
    RoadLiability,
    | "id"
    | "type"
    | "vehicleId"
    | "attributedContractId"
    | "amount"
    | "currency"
    | "occurredAt"
    | "authoritativeSourceKey"
  >,
): Promise<void> {
  if (liability.attributedContractId == null) {
    return Promise.resolve();
  }
  return writeOutboxEvent(tx, {
    eventType: ROAD_LIABILITY_RECEIVED_OUTBOX_EVENT,
    aggregateType: ROAD_LIABILITY_OUTBOX_AGGREGATE,
    aggregateId: liability.id,
    dedupeKey: `${ROAD_LIABILITY_RECEIVED_OUTBOX_EVENT}:${liability.id}`,
    payload: {
      liabilityId: liability.id,
      contractId: liability.attributedContractId,
      vehicleId: liability.vehicleId,
      type: liability.type,
      sourceKey: liability.authoritativeSourceKey,
      amount: liability.amount,
      currency: liability.currency,
      occurredAt: liability.occurredAt.toISOString(),
    },
  }).then(() => undefined);
}

function maybeWriteChargeableOutbox(
  tx: Tx,
  liability: Pick<
    RoadLiability,
    | "id"
    | "type"
    | "vehicleId"
    | "attributedContractId"
    | "amount"
    | "currency"
    | "occurredAt"
    | "authoritativeSourceKey"
    | "confirmationStatus"
    | "attributionStatus"
    | "collectionStatus"
  >,
): Promise<void> {
  if (!isChargeableRoadLiability(liability) || liability.attributedContractId == null) {
    return Promise.resolve();
  }
  return writeOutboxEvent(tx, {
    eventType: ROAD_LIABILITY_OUTBOX_EVENT,
    aggregateType: ROAD_LIABILITY_OUTBOX_AGGREGATE,
    aggregateId: liability.id,
    dedupeKey: `${ROAD_LIABILITY_OUTBOX_EVENT}:${liability.id}`,
    payload: {
      liabilityId: liability.id,
      contractId: liability.attributedContractId,
      vehicleId: liability.vehicleId,
      type: liability.type,
      sourceKey: liability.authoritativeSourceKey,
      amount: liability.amount,
      currency: liability.currency,
      occurredAt: liability.occurredAt.toISOString(),
    },
  }).then(() => undefined);
}

async function maybeWriteRoadLiabilityNotificationOutbox(
  tx: Tx,
  liability: Pick<
    RoadLiability,
    | "id"
    | "type"
    | "vehicleId"
    | "attributedContractId"
    | "amount"
    | "currency"
    | "occurredAt"
    | "authoritativeSourceKey"
    | "confirmationStatus"
    | "attributionStatus"
    | "collectionStatus"
  >,
): Promise<void> {
  await maybeWriteRoadLiabilityReceivedOutbox(tx, liability);
  await maybeWriteChargeableOutbox(tx, liability);
}

async function syncProviderReferenceRegistry(
  tx: Tx,
  liabilityId: string,
  eventType: RoadLiabilityType,
  externalReference: string | null | undefined,
  authoritative: boolean,
): Promise<void> {
  if (!authoritative) return;
  const ref = externalReference?.trim();
  if (!ref) return;
  const chargeCategory = roadLiabilityTypeToChargeCategory(eventType);
  if (!chargeCategory) return;
  await registerProviderAuthoritativeReference(tx, {
    chargeCategory,
    referenceNumber: ref,
    roadLiabilityId: liabilityId,
  });
}

export function createRoadLiabilityService(fastify: FastifyInstance) {
  const prisma = fastify.prisma;

  async function ingestRoadObservation(raw: NormalizedRoadObservationInput) {
    const receivedAt = raw.receivedAt ?? new Date();
    const sourceKey = raw.sourceKey.trim();
    const gpsInference = sourceKey === "GPS_INFERENCE";
    const authoritative = gpsInference ? false : Boolean(raw.authoritative);
    const amount = gpsInference ? null : normalizeRoadAmountFils(raw.amount);
    const zeroHistoryOnly = !gpsInference && amount === 0;
    const currency = amount != null ? (raw.currency?.trim() || "AED") : null;
    const externalEventId = raw.externalEventId?.trim() || null;

    return withTransaction(prisma, async (tx) => {
      const vehicles = createVehicleMatchService(tx);
      const attribution = createContractAttributionService(tx);
      const observationMatch = createObservationMatchService(tx);

      const matchedVehicle = await vehicles.matchVehicle({
        vehicleId: raw.vehicleId,
        plateNumber: raw.plateNumber,
        externalVehicleRef: raw.externalVehicleRef,
      });
      const vehicleIdForAttribution = matchedVehicle.ambiguous
        ? null
        : (matchedVehicle.vehicleId ?? raw.vehicleId ?? null);

      const fingerprint = fingerprintFor(
        { ...raw, sourceKey, vehicleId: vehicleIdForAttribution },
        { plateNumberNormalized: matchedVehicle.plateNumberNormalized, amount },
      );

      await acquireAdvisoryLock(tx, ROAD_LIABILITY_INGEST_LOCK_NS, fingerprint);

      if (externalEventId) {
        const existingByExternal = await tx.roadLiabilityObservation.findUnique({
          where: {
            sourceKey_externalEventId: { sourceKey, externalEventId },
          },
          include: { liability: true },
        });
        if (existingByExternal) {
          return {
            observationId: existingByExternal.id,
            liabilityId: existingByExternal.liabilityId,
            duplicated: true,
          };
        }
      }

      const existingByFingerprint = await tx.roadLiabilityObservation.findUnique({
        where: { ingestionFingerprint: fingerprint },
        include: { liability: true },
      });
      if (existingByFingerprint) {
        return {
          observationId: existingByFingerprint.id,
          liabilityId: existingByFingerprint.liabilityId,
          duplicated: true,
        };
      }

      if (gpsInference && vehicleIdForAttribution && raw.gateId) {
        const jitter = await observationMatch.findDuplicateGpsInference({
          vehicleId: vehicleIdForAttribution,
          gateId: raw.gateId,
          occurredAt: raw.occurredAt,
        });
        if (jitter) {
          return {
            observationId: jitter.id,
            liabilityId: jitter.liabilityId,
            duplicated: true,
          };
        }
      }

      const custody = await attribution.attributeByVehiclePossession({
        vehicleId: vehicleIdForAttribution,
        occurredAt: raw.occurredAt,
      });
      const attributionStatus =
        custody.status === "MATCHED"
          ? "MATCHED"
          : custody.status === "AMBIGUOUS"
            ? "AMBIGUOUS"
            : "UNMATCHED";
      const attributedContractId = custody.status === "MATCHED" ? custody.contractId : null;

      let liabilityId: string | null = null;

      if (zeroHistoryOnly) {
        liabilityId = null;
      } else if (authoritative) {
        const prediction = await observationMatch.findGpsPredictionCandidate({
          vehicleId: vehicleIdForAttribution,
          gateId: raw.gateId ?? null,
          eventType: raw.eventType,
          occurredAt: raw.occurredAt,
        });
        if (prediction?.liability) {
          const collectionStatus = deriveCollectionStatus({
            confirmationStatus: "CONFIRMED",
            attributionStatus,
            attributedContractId,
            amount,
            current: prediction.liability.collectionStatus,
          });
          const updated = await tx.roadLiability.update({
            where: { id: prediction.liability.id },
            data: {
              type: raw.eventType,
              vehicleId: vehicleIdForAttribution,
              occurredAt: raw.occurredAt,
              gateId: raw.gateId ?? prediction.liability.gateId,
              locationLabel: raw.locationLabel ?? prediction.liability.locationLabel,
              amount,
              currency,
              authoritativeSourceKey: sourceKey,
              authoritativeExternalReference: raw.externalReference?.trim() || null,
              confirmationStatus: "CONFIRMED",
              attributionStatus,
              collectionStatus,
              attributedContractId,
              confirmedAt: receivedAt,
            },
          });
          liabilityId = updated.id;
          await maybeWriteRoadLiabilityNotificationOutbox(tx, updated);
        }
      }

      if (!liabilityId && !zeroHistoryOnly) {
        const confirmationStatus = authoritative ? "CONFIRMED" : "PENDING_CONFIRMATION";
        const collectionStatus = deriveCollectionStatus({
          confirmationStatus,
          attributionStatus,
          attributedContractId,
          amount,
        });
        const created = await tx.roadLiability.create({
          data: {
            type: raw.eventType,
            vehicleId: vehicleIdForAttribution,
            occurredAt: raw.occurredAt,
            gateId: raw.gateId ?? null,
            locationLabel: raw.locationLabel ?? null,
            amount,
            currency,
            authoritativeSourceKey: authoritative ? sourceKey : null,
            authoritativeExternalReference: authoritative
              ? raw.externalReference?.trim() || null
              : null,
            confirmationStatus,
            attributionStatus,
            collectionStatus,
            attributedContractId,
            confirmedAt: authoritative ? receivedAt : null,
          },
        });
        liabilityId = created.id;
        await maybeWriteRoadLiabilityNotificationOutbox(tx, created);
      }

      if (liabilityId) {
        await syncProviderReferenceRegistry(
          tx,
          liabilityId,
          raw.eventType,
          raw.externalReference,
          authoritative,
        );
      }

      try {
        const observation = await tx.roadLiabilityObservation.create({
          data: {
            sourceKey,
            authoritative,
            externalEventId,
            ingestionFingerprint: fingerprint,
            eventType: raw.eventType,
            vehicleId: vehicleIdForAttribution,
            plateNumberNormalized: matchedVehicle.plateNumberNormalized,
            externalVehicleRef: raw.externalVehicleRef?.trim() || null,
            occurredAt: raw.occurredAt,
            amount,
            currency,
            externalReference: raw.externalReference?.trim() || null,
            gateId: raw.gateId ?? null,
            locationLabel: raw.locationLabel ?? null,
            confidence: gpsInference ? (raw.confidence ?? null) : raw.confidence ?? null,
            liabilityId,
            receivedAt,
          },
        });
        return { observationId: observation.id, liabilityId, duplicated: false };
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        const raced = await tx.roadLiabilityObservation.findUnique({
          where: { ingestionFingerprint: fingerprint },
        });
        return {
          observationId: raced?.id ?? null,
          liabilityId: raced?.liabilityId ?? liabilityId,
          duplicated: true,
        };
      }
    });
  }

  function buildListWhere(query: ListRoadLiabilitiesQuery): Prisma.RoadLiabilityWhereInput {
    const and: Prisma.RoadLiabilityWhereInput[] = [];
    // Official zero is history on the observation only. GPS predictions keep a
    // null amount and stay visible; a stored 0 must never enter staff queues.
    and.push({ OR: [{ amount: null }, { amount: { gt: 0 } }] });
    if (query.collectionStatus !== "void") {
      and.push({ collectionStatus: { not: "VOID" } });
    }
    if (query.type) and.push({ type: roadLiabilityTypeFromDto(query.type) });
    if (query.kind === "toll") and.push({ type: "SALIK_TOLL" });
    if (query.kind === "parking") and.push({ type: "SALIK_PARKING" });
    if (query.kind === "violation") {
      and.push({ type: { in: ["RTA_VIOLATION", "SALIK_VIOLATION"] } });
    }
    if (query.confirmationStatus) {
      and.push({ confirmationStatus: confirmationStatusFromDto(query.confirmationStatus) });
    }
    if (query.attributionStatus) {
      and.push({ attributionStatus: attributionStatusFromDto(query.attributionStatus) });
    }
    if (query.collectionStatus) {
      and.push({ collectionStatus: collectionStatusFromDto(query.collectionStatus) });
    }
    if (query.vehicleId) and.push({ vehicleId: query.vehicleId });
    if (query.contractId) and.push({ attributedContractId: query.contractId });
    // Contract-first, exactly like `resolveRoadLiabilityCompany`: an attributed
    // Contract decides the company, and the Vehicle only answers for liabilities
    // that have no Contract. Filtering on the Vehicle unconditionally would show a
    // UNIQUE-vehicle liability under UNIQUE even though its ELITE Contract owns it.
    if (query.companyId) {
      and.push({
        OR: [
          { attributedContract: { companyId: query.companyId } },
          { attributedContractId: null, vehicle: { companyId: query.companyId } },
        ],
      });
    }
    if (query.occurredFrom || query.occurredTo) {
      and.push({
        occurredAt: {
          ...(query.occurredFrom ? { gte: query.occurredFrom } : {}),
          ...(query.occurredTo ? { lte: query.occurredTo } : {}),
        },
      });
    }
    if (query.channel === "RTA") {
      and.push({ type: "RTA_VIOLATION" });
    } else if (query.channel === "SALIK") {
      and.push({ type: { in: ["SALIK_TOLL", "SALIK_VIOLATION", "SALIK_PARKING"] } });
    }
    if (query.queue === "collectible") {
      and.push(COLLECTIBLE_WHERE);
    } else if (query.queue === "needs_attention") {
      and.push(NEEDS_ATTENTION_WHERE);
    } else if (query.queue === "settled") {
      and.push(SETTLED_WHERE);
    }
    if (query.sourceKey) {
      and.push({
        OR: [
          { authoritativeSourceKey: query.sourceKey },
          { observations: { some: { sourceKey: query.sourceKey } } },
        ],
      });
    }
    if (query.search) {
      and.push({
        OR: [
          { vehicle: { vehicleName: { contains: query.search, mode: "insensitive" } } },
          { vehicle: { plateNumber: { contains: query.search, mode: "insensitive" } } },
          {
            attributedContract: {
              contractNumber: { contains: query.search, mode: "insensitive" },
            },
          },
          {
            attributedContract: {
              customer: { name: { contains: query.search, mode: "insensitive" } },
            },
          },
          { authoritativeExternalReference: { contains: query.search, mode: "insensitive" } },
          { locationLabel: { contains: query.search, mode: "insensitive" } },
          {
            observations: {
              some: { externalReference: { contains: query.search, mode: "insensitive" } },
            },
          },
        ],
      });
    }
    return and.length ? { AND: and } : {};
  }

  async function outstandingCustomerAmount(
    where: Prisma.RoadLiabilityWhereInput,
    types?: RoadLiabilityType[],
  ): Promise<number> {
    const scoped: Prisma.RoadLiabilityWhereInput = {
      AND: [
        where,
        { confirmationStatus: "CONFIRMED", collectionStatus: "OPEN" },
        ...(types ? [{ type: { in: types } }] : []),
      ],
    };
    const [charged, uncharged] = await Promise.all([
      prisma.roadLiabilityCustomerCharge.aggregate({
        where: { roadLiability: scoped },
        _sum: { customerChargeAmount: true },
      }),
      prisma.roadLiability.aggregate({
        where: { AND: [scoped, { customerCharge: null }] },
        _sum: { amount: true },
      }),
    ]);
    return (charged._sum.customerChargeAmount ?? 0) + (uncharged._sum.amount ?? 0);
  }

  async function summary(query: SummaryRoadLiabilitiesQuery = {}): Promise<RoadLiabilitySummary> {
    const where = buildListWhere({
      ...query,
      page: 1,
      pageSize: 1,
    });
    const [
      total,
      pendingConfirmationCount,
      confirmedOpenCount,
      confirmedOpenAmount,
      matchedCount,
      unmatchedCount,
      ambiguousCount,
      settledCount,
      needsAttentionCount,
      unresolvedExceptionCount,
      outstandingSalikTollAmount,
      outstandingParkingAmount,
      outstandingViolationAmount,
      rtaViolations,
      salikTolls,
      salikParking,
      salikViolations,
    ] = await Promise.all([
      prisma.roadLiability.count({ where }),
      prisma.roadLiability.count({
        where: { AND: [where, { confirmationStatus: "PENDING_CONFIRMATION" }] },
      }),
      prisma.roadLiability.count({
        where: { AND: [where, { confirmationStatus: "CONFIRMED", collectionStatus: "OPEN" }] },
      }),
      outstandingCustomerAmount(where),
      prisma.roadLiability.count({ where: { AND: [where, { attributionStatus: "MATCHED" }] } }),
      prisma.roadLiability.count({ where: { AND: [where, { attributionStatus: "UNMATCHED" }] } }),
      prisma.roadLiability.count({ where: { AND: [where, { attributionStatus: "AMBIGUOUS" }] } }),
      prisma.roadLiability.count({ where: { AND: [where, { collectionStatus: "SETTLED" }] } }),
      prisma.roadLiability.count({ where: { AND: [where, NEEDS_ATTENTION_WHERE] } }),
      prisma.salikCanonicalEvent.count({
        where: {
          ...(query.companyId ? { companyId: query.companyId } : {}),
          OR: [
            { attachStatus: { in: ["BLOCKED", "DEFERRED"] } },
            { eligibility: "REVIEW" },
          ],
        },
      }),
      outstandingCustomerAmount(where, ["SALIK_TOLL"]),
      outstandingCustomerAmount(where, ["SALIK_PARKING"]),
      outstandingCustomerAmount(where, ["RTA_VIOLATION", "SALIK_VIOLATION"]),
      prisma.roadLiability.count({ where: { AND: [where, { type: "RTA_VIOLATION" }] } }),
      prisma.roadLiability.count({ where: { AND: [where, { type: "SALIK_TOLL" }] } }),
      prisma.roadLiability.count({ where: { AND: [where, { type: "SALIK_PARKING" }] } }),
      prisma.roadLiability.count({ where: { AND: [where, { type: "SALIK_VIOLATION" }] } }),
    ]);

    return {
      total,
      pendingConfirmationCount,
      confirmedOpenCount,
      confirmedOpenAmount,
      matchedCount,
      unmatchedCount,
      ambiguousCount,
      settledCount,
      needsAttentionCount,
      unresolvedExceptionCount,
      outstandingSalikTollAmount,
      outstandingParkingAmount,
      outstandingViolationAmount,
      byType: { rtaViolations, salikTolls, salikParking, salikViolations },
      providers: {
        rtaConfigured: createRtaProvider().configured,
        salikConfigured: createSalikProvider().configured,
        tarsTrafficCapabilityVerified: false,
      },
    };
  }

  async function list(query: ListRoadLiabilitiesQuery) {
    const where = buildListWhere(query);
    const { field, direction } = parseSort(query.sort, SORTABLE, {
      field: "occurredAt",
      direction: "desc",
    });
    return paginate({
      page: query.page,
      pageSize: query.pageSize,
      count: () => prisma.roadLiability.count({ where }),
      findMany: async (skip, take) => {
        const rows = await prisma.roadLiability.findMany({
          where,
          include: ROAD_LIABILITY_LIST_INCLUDE,
          orderBy: { [field]: direction },
          skip,
          take,
        });
        return rows.map(toListItem);
      },
    });
  }

  async function get(id: string) {
    const row = await prisma.roadLiability.findUnique({
      where: { id },
      include: ROAD_LIABILITY_LIST_INCLUDE,
    });
    if (!row) throw roadLiabilityNotFoundError();
    const event = await prisma.salikCanonicalEvent.findUnique({
      where: { liabilityId: id },
      select: {
        occurrencePrecision: true,
        officePaidFils: true,
        officeDueFils: true,
      },
    });
    const chargeId = row.customerCharge?.id;
    const historyRows = chargeId
      ? await prisma.auditLog.findMany({
          where: {
            action: "ROAD_LIABILITY_CHARGE_INCREASED",
            entityType: "road_liability_customer_charge",
            entityId: chargeId,
          },
          include: { actor: { select: { name: true } } },
          orderBy: { createdAt: "asc" },
          take: 50,
        })
      : [];
    const adjustmentHistory = historyRows.map((entry) => {
      const metadata = (entry.metadata ?? {}) as Record<string, unknown>;
      return {
        at: entry.createdAt,
        actorName: entry.actor?.name ?? null,
        previousCustomerChargeAmount:
          typeof metadata.previousCustomerChargeAmount === "number"
            ? metadata.previousCustomerChargeAmount
            : null,
        customerChargeAmount:
          typeof metadata.customerChargeAmount === "number"
            ? metadata.customerChargeAmount
            : (row.customerCharge?.customerChargeAmount ?? 0),
        officialAmount:
          typeof metadata.officialAmount === "number"
            ? metadata.officialAmount
            : (row.customerCharge?.officialAmountSnapshot ?? row.amount ?? 0),
        adjustmentReason:
          typeof metadata.adjustmentReason === "string" ? metadata.adjustmentReason : null,
      };
    });
    const precision =
      event?.occurrencePrecision === "DATE_ONLY" || event?.occurrencePrecision === "TIMESTAMP"
        ? event.occurrencePrecision
        : null;
    return toDetail(row, {
      occurrencePrecision: precision,
      officePaidFils: event?.officePaidFils ?? null,
      officeDueFils: event?.officeDueFils ?? null,
      adjustmentHistory,
    });
  }

  async function listChargeableLiabilitiesForContract(contractId: string) {
    const rows = await prisma.roadLiability.findMany({
      where: {
        attributedContractId: contractId,
        confirmationStatus: "CONFIRMED",
        attributionStatus: "MATCHED",
        collectionStatus: "OPEN",
        amount: { gt: 0 },
      },
      orderBy: { occurredAt: "asc" },
    });
    return rows.map(toChargeable).filter((row): row is NonNullable<typeof row> => row != null);
  }

  return {
    ingestRoadObservation,
    summary,
    list,
    get,
    listChargeableLiabilitiesForContract,
  };
}
