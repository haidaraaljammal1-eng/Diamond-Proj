import type { FastifyInstance } from "fastify";
import type { Prisma, TarsPortalJobKind } from "@prisma/client";
import { createPortalJobQueue } from "src/modules/integrations/tars-portal/portal-job.queue";
import { resolvePortalBaseUrl } from "src/modules/integrations/tars-portal/portal-base-url";
import { getTarsPortalConfig } from "src/modules/integrations/tars-portal/tars-portal.config";
import type { FinesPullRange, TarsFinesPullPayload } from "src/modules/integrations/tars-portal/fines/types";

const OVERLAP_MS = 2 * 24 * 60 * 60 * 1000;

export function resolveDefaultFinesRange(lastPulledAt: Date | null, now = new Date()): FinesPullRange {
  const to = now;
  const from = new Date(
    (lastPulledAt?.getTime() ?? now.getTime() - 7 * 24 * 60 * 60 * 1000) - OVERLAP_MS,
  );
  return { from, to };
}

export function createTarsFinesEnqueueService(app: FastifyInstance) {
  const prisma = app.prisma;
  const queue = createPortalJobQueue(prisma);

  async function enqueuePull(
    companyId: number,
    kind: TarsPortalJobKind,
    payload: TarsFinesPullPayload,
    dedupeKey: string,
  ) {
    const portal = kind === "PULL_SALIK" ? "SALIK" : "TARS";
    return queue.enqueue({
      companyId,
      portal,
      kind,
      dedupeKey,
      payload: payload as Prisma.InputJsonValue,
    });
  }

  async function enqueueScheduledCompanyPull(companyId: number, companyCode: string) {
    if (!getTarsPortalConfig().finesEnabled) return 0;
    const baseUrl = resolvePortalBaseUrl(companyCode);
    let enqueued = 0;
    for (const spec of [
      { kind: "PULL_SALIK" as const, syncKind: "SALIK" as const },
      { kind: "PULL_FINES" as const, syncKind: "FINES" as const },
    ]) {
      if (spec.kind==="PULL_SALIK" && (process.env.SALIK_READ_ENABLED==="true" || process.env.SALIK_FINANCIAL_INGEST_ENABLED==="true")) continue;
      const state = await prisma.tarsFineSyncState.findUnique({
        where: { companyId_kind: { companyId, kind: spec.syncKind } },
      });
      const range = resolveDefaultFinesRange(state?.lastPulledAt ?? null);
      const bucket = Math.floor(Date.now() / (60 * 60 * 1000));
      const dedupeKey = `${spec.kind}:${companyId}:${bucket}`;
      const payload: TarsFinesPullPayload = {
        ...(baseUrl ? { portalBaseUrl: baseUrl } : {}),
        rangeFrom: range.from.toISOString(),
        rangeTo: range.to.toISOString(),
      };
      await enqueuePull(companyId, spec.kind, payload, dedupeKey);
      enqueued += 1;
    }
    return enqueued;
  }

  async function enqueueContractPlateFines(input: {
    companyId: number;
    companyCode: string;
    contractId: string;
    plateNumber: string;
    range: FinesPullRange;
  }) {
    if (!getTarsPortalConfig().finesEnabled) return null;
    const baseUrl = resolvePortalBaseUrl(input.companyCode);
    const dedupeKey = `PULL_FINES:contract:${input.contractId}:${input.range.from.toISOString()}`;
    return enqueuePull(input.companyId, "PULL_FINES", {
      ...(baseUrl ? { portalBaseUrl: baseUrl } : {}),
      rangeFrom: input.range.from.toISOString(),
      rangeTo: input.range.to.toISOString(),
      plateNumber: input.plateNumber,
      contractId: input.contractId,
    }, dedupeKey);
  }

  return { enqueueScheduledCompanyPull, enqueueContractPlateFines, enqueuePull, resolveDefaultFinesRange };
}