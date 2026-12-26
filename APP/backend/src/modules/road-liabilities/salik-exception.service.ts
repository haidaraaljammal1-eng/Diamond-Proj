import type { FastifyInstance } from "fastify";
import type { Prisma, SalikAttachStatus } from "@prisma/client";
import { paginate } from "src/lib/http/pagination";
import { AppError } from "src/lib/errors/app-error";
import { ErrorCode } from "src/constants/error-codes";
import { retrySalikCanonicalAttach } from "src/modules/integrations/tars-portal/salik/financial-attach";
import type { SalikExceptionListQuery } from "src/modules/road-liabilities/road-liability.schema";

const HUMAN_REASONS = new Set([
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
  "COMPANY_MISMATCH",
]);

export function createSalikExceptionService(fastify: FastifyInstance) {
  const prisma = fastify.prisma;

  async function list(query: SalikExceptionListQuery) {
    const blockedStatuses: SalikAttachStatus[] = ["BLOCKED", "DEFERRED"];
    const where: Prisma.SalikCanonicalEventWhereInput = {
      ...(query.companyId ? { companyId: query.companyId } : {}),
      OR: [{ attachStatus: { in: blockedStatuses } }, { eligibility: "REVIEW" }],
      ...(query.search
        ? {
            AND: [
              {
                OR: [
                  { officialRef: { contains: query.search, mode: "insensitive" } },
                  { plateNumberNormalized: { contains: query.search, mode: "insensitive" } },
                ],
              },
            ],
          }
        : {}),
    };

    return paginate({
      page: query.page,
      pageSize: query.pageSize,
      count: () => prisma.salikCanonicalEvent.count({ where }),
      findMany: async (skip, take) => {
        const rows = await prisma.salikCanonicalEvent.findMany({
          where,
          include: {
            exceptions: { orderBy: { createdAt: "desc" }, take: 1 },
          },
          orderBy: { occurredAt: "desc" },
          skip,
          take,
        });
        return rows.map((row) => {
          const reason = row.exceptions[0]?.reason ?? row.eligibility;
          const retryable =
            row.attachStatus === "DEFERRED" ||
            (row.attachStatus === "BLOCKED" && !HUMAN_REASONS.has(reason));
          return {
            id: row.id,
            companyId: row.companyId,
            reason,
            officialRef: row.officialRef,
            feed: row.lastFeed,
            createdAt: row.exceptions[0]?.createdAt ?? row.createdAt,
            retryable,
            canonicalEventId: row.id,
            attachStatus: row.attachStatus,
            eligibility: row.eligibility,
            liabilityId: row.liabilityId,
            vehicleId: row.vehicleId,
            plateNumber: row.plateNumberNormalized,
            amountFils: row.amountFils,
            attributedContractId: row.attributedContractId,
          };
        });
      },
    });
  }

  async function retry(eventId: string, actorUserId: number) {
    const event = await prisma.salikCanonicalEvent.findUnique({ where: { id: eventId } });
    if (!event) {
      throw new AppError({ code: ErrorCode.NOT_FOUND, message: "Exception not found" });
    }
    if (event.attachStatus === "ATTACHED" && event.liabilityId) {
      throw new AppError({
        code: ErrorCode.CONFLICT,
        message: "This event is already attached",
      });
    }
    const outcome = await retrySalikCanonicalAttach(fastify, eventId);
    await prisma.auditLog.create({
      data: {
        actorUserId,
        action: "SALIK_ATTACH_RETRY",
        entityType: "salik_canonical_event",
        entityId: eventId,
        metadata: {
          companyId: event.companyId,
          officialRef: event.officialRef,
          previousAttachStatus: event.attachStatus,
          outcome,
        },
      },
    });
    if (outcome === "disabled") {
      throw new AppError({
        code: ErrorCode.CONFLICT,
        message: "Financial attachment is disabled",
      });
    }
    const refreshed = await prisma.salikCanonicalEvent.findUniqueOrThrow({ where: { id: eventId } });
    return {
      id: refreshed.id,
      outcome,
      attachStatus: refreshed.attachStatus,
      liabilityId: refreshed.liabilityId,
    };
  }

  return { list, retry };
}
