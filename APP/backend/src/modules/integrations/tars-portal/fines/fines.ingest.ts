import type { FastifyInstance } from "fastify";
import type { TarsFineSyncKind, TarsPortalKind } from "@prisma/client";
import { createRoadLiabilityService } from "src/modules/road-liabilities/road-liability.service";
import type { NormalizedRoadObservationInput } from "src/modules/road-liabilities/road-liability.types";
import { notifyTarsUnmatchedRows } from "src/modules/integrations/tars-portal/fines/portal-fines-notify";
import type { TarsFinesIngestStats } from "src/modules/integrations/tars-portal/fines/types";

export function createTarsFinesIngestService(app: FastifyInstance) {
  const prisma = app.prisma;
  const roadLiabilities = createRoadLiabilityService(app);

  async function ingestObservations(
    input: {
      companyId: number;
      portal: TarsPortalKind;
      syncKind: TarsFineSyncKind;
      observations: NormalizedRoadObservationInput[];
      rejectedCount?: number;
    },
  ): Promise<TarsFinesIngestStats> {
    if (
      input.syncKind === "SALIK" &&
      (process.env.SALIK_READ_ENABLED === "true" || process.env.SALIK_FINANCIAL_INGEST_ENABLED === "true")
    ) {
      return {
        created: 0,
        duplicated: 0,
        unmatched: 0,
        ambiguous: 0,
        rejected: input.observations.length + (input.rejectedCount ?? 0),
        syncKind: input.syncKind,
        companyId: input.companyId,
        portal: input.portal,
      };
    }

    let created = 0;
    let duplicated = 0;
    let unmatched = 0;
    let ambiguous = 0;
    let ingestFailures = 0;

    for (const observation of input.observations) {
      try {
        const outcome = await roadLiabilities.ingestRoadObservation(observation);
        if (outcome.duplicated) {
          duplicated += 1;
          continue;
        }
        created += 1;
        if (!outcome.liabilityId) continue;
        const liability = await prisma.roadLiability.findUnique({
          where: { id: outcome.liabilityId },
          select: { attributionStatus: true, collectionStatus: true },
        });
        if (liability?.attributionStatus === "UNMATCHED") unmatched += 1;
        if (liability?.attributionStatus === "AMBIGUOUS") ambiguous += 1;
      } catch {
        ingestFailures += 1;
      }
    }

    if (ingestFailures > 0) {
      await prisma.tarsFineSyncState.upsert({
        where: { companyId_kind: { companyId: input.companyId, kind: input.syncKind } },
        create: {
          companyId: input.companyId,
          kind: input.syncKind,
          lastErrorCode: "INGEST_PARTIAL_FAILURE",
        },
        update: { lastErrorCode: "INGEST_PARTIAL_FAILURE" },
      });
      throw new Error("INGEST_PARTIAL_FAILURE");
    }

    const now = new Date();
    await prisma.tarsFineSyncState.upsert({
      where: { companyId_kind: { companyId: input.companyId, kind: input.syncKind } },
      create: {
        companyId: input.companyId,
        kind: input.syncKind,
        lastPulledAt: now,
        lastRowCount: input.observations.length,
        lastUnmatchedCount: unmatched + ambiguous,
      },
      update: {
        lastPulledAt: now,
        lastRowCount: input.observations.length,
        lastUnmatchedCount: unmatched + ambiguous,
        lastErrorCode: null,
      },
    });

    const company = await prisma.operatingCompany.findUnique({
      where: { id: input.companyId },
      select: { legalNameEn: true },
    });
    await notifyTarsUnmatchedRows(prisma, "notify" in app ? app.notify : undefined, {
      companyId: input.companyId,
      companyName: company?.legalNameEn ?? `Company ${input.companyId}`,
      syncKind: input.syncKind,
      unmatchedCount: unmatched,
      ambiguousCount: ambiguous,
    });

    return {
      created,
      duplicated,
      unmatched,
      ambiguous,
      rejected: input.rejectedCount ?? 0,
      syncKind: input.syncKind,
      companyId: input.companyId,
      portal: input.portal,
    };
  }

  return { ingestObservations };
}