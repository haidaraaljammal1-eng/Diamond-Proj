import type { FastifyInstance } from "fastify";
import type { AuthUser } from "src/lib/context/auth-context";
import {
  accessibleCompanyIdsForTars,
  assertTarsCompanyAccess,
} from "src/modules/integrations/tars-portal/tars-portal-company-access";
import {
  createTarsFinesEnqueueService,
  resolveDefaultFinesRange,
} from "src/modules/integrations/tars-portal/fines/fines.enqueue";
import { getTarsPortalConfig } from "src/modules/integrations/tars-portal/tars-portal.config";

export function createTarsPortalFinesAdminService(app: FastifyInstance) {
  const prisma = app.prisma;
  const enqueue = createTarsFinesEnqueueService(app);

  async function listStatus(user: AuthUser) {
    const companies = await prisma.operatingCompany.findMany({
      where: { isActive: true },
      select: { id: true, code: true, legalNameEn: true },
      orderBy: { id: "asc" },
    });
    const allowed = new Set(accessibleCompanyIdsForTars(user, companies.map((c) => c.id)));
    const states = await prisma.tarsFineSyncState.findMany({
      where: { companyId: { in: [...allowed] } },
    });
    const byCompany = new Map<number, {
      companyId: number;
      companyCode: string;
      companyName: string;
      salikLastPulledAt: string | null;
      finesLastPulledAt: string | null;
      unmatchedCount: number;
    }>();

    for (const company of companies) {
      if (!allowed.has(company.id)) continue;
      byCompany.set(company.id, {
        companyId: company.id,
        companyCode: company.code,
        companyName: company.legalNameEn,
        salikLastPulledAt: null,
        finesLastPulledAt: null,
        unmatchedCount: 0,
      });
    }

    for (const state of states) {
      const row = byCompany.get(state.companyId);
      if (!row) continue;
      const pulledAt = state.lastPulledAt?.toISOString() ?? null;
      if (state.kind === "SALIK") row.salikLastPulledAt = pulledAt;
      if (state.kind === "FINES") row.finesLastPulledAt = pulledAt;
      row.unmatchedCount += state.lastUnmatchedCount ?? 0;
    }

    return [...byCompany.values()];
  }

  async function triggerSync(user: AuthUser, companyId: number) {
    await assertTarsCompanyAccess(prisma, user, companyId);
    if (!getTarsPortalConfig().finesEnabled) {
      return { enqueued: 0, message: "FINES_DISABLED" };
    }
    const range = resolveDefaultFinesRange(
      (
        await prisma.tarsFineSyncState.findFirst({
          where: { companyId },
          orderBy: { lastPulledAt: "desc" },
        })
      )?.lastPulledAt ?? null,
    );
    const bucket = Date.now();
    const payload = {
      rangeFrom: range.from.toISOString(),
      rangeTo: range.to.toISOString(),
    };
    const independent = process.env.SALIK_READ_ENABLED==="true" || process.env.SALIK_FINANCIAL_INGEST_ENABLED==="true";
    if (!independent) await enqueue.enqueuePull(companyId, "PULL_SALIK", payload, `MANUAL:SALIK:${companyId}:${bucket}`);
    await enqueue.enqueuePull(companyId, "PULL_FINES", payload, `MANUAL:FINES:${companyId}:${bucket}`);
    return { enqueued: independent?1:2 };
  }

  return { listStatus, triggerSync };
}