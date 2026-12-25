import type { FastifyInstance } from "fastify";
import { env } from "src/config/env";
import { getTarsPortalConfig } from "src/modules/integrations/tars-portal/tars-portal.config";
import { portalGloballyEnabled } from "src/modules/integrations/tars-portal/portal-active.cache";
import { createTarsFinesEnqueueService } from "src/modules/integrations/tars-portal/fines/fines.enqueue";

const MS_PER_HOUR = 60 * 60 * 1000;

export function createTarsFinesCycle(app: FastifyInstance) {
  const prisma = app.prisma;
  const enqueueSvc = createTarsFinesEnqueueService(app);

  async function enqueueReviewClosedContractFines(): Promise<number> {
    const since = new Date(Date.now() - MS_PER_HOUR);
    const contracts = await prisma.contract.findMany({
      where: {
        status: { in: ["REVIEW", "CLOSED"] },
        updatedAt: { gte: since },
      },
      select: {
        id: true,
        companyId: true,
        company: { select: { code: true } },
        vehicle: { select: { plateNumber: true } },
        carOut: { select: { occurredAt: true } },
        carIn: { select: { occurredAt: true } },
      },
      take: 60,
    });
    let enqueued = 0;
    for (const contract of contracts) {
      const plate = contract.vehicle?.plateNumber;
      const carOutAt = contract.carOut?.occurredAt;
      if (!plate || !carOutAt) continue;
      const rangeTo = contract.carIn?.occurredAt ?? new Date();
      const job = await enqueueSvc.enqueueContractPlateFines({
        companyId: contract.companyId,
        companyCode: contract.company.code,
        contractId: contract.id,
        plateNumber: plate,
        range: { from: carOutAt, to: rangeTo },
      });
      if (job) enqueued += 1;
    }
    return enqueued;
  }

  async function runTarsFinesCycle(): Promise<{
    companiesPolled: number;
    jobsEnqueued: number;
    contractChecks: number;
  }> {
    if (!portalGloballyEnabled() || !getTarsPortalConfig().finesEnabled) {
      return { companiesPolled: 0, jobsEnqueued: 0, contractChecks: 0 };
    }

    const intervalHours = env.TARS_FINES_PULL_INTERVAL_HOURS;
    const intervalMs = intervalHours * MS_PER_HOUR;
    const dueBefore = new Date(Date.now() - intervalMs);

    const companies = await prisma.operatingCompany.findMany({
      where: { isActive: true },
      select: { id: true, code: true },
    });

    let jobsEnqueued = 0;
    let companiesPolled = 0;
    for (const company of companies) {
      const salikState = await prisma.tarsFineSyncState.findUnique({
        where: { companyId_kind: { companyId: company.id, kind: "SALIK" } },
      });
      const finesState = await prisma.tarsFineSyncState.findUnique({
        where: { companyId_kind: { companyId: company.id, kind: "FINES" } },
      });
      const lastSalik = (process.env.SALIK_READ_ENABLED==="true" || process.env.SALIK_FINANCIAL_INGEST_ENABLED==="true")?null:salikState?.lastPulledAt;
      const lastFines = finesState?.lastPulledAt;
      const lastPull = lastSalik && lastFines
        ? new Date(Math.min(lastSalik.getTime(), lastFines.getTime()))
        : lastSalik ?? lastFines ?? null;
      if (lastPull && lastPull > dueBefore) continue;

      const [tarsAccount, salikAccount] = await Promise.all([
        prisma.tarsPortalAccount.findUnique({
          where: { companyId_portal: { companyId: company.id, portal: "TARS" } },
        }),
        prisma.tarsPortalAccount.findUnique({
          where: { companyId_portal: { companyId: company.id, portal: "SALIK" } },
        }),
      ]);
      if (!tarsAccount?.enabled && !salikAccount?.enabled) continue;

      if ((process.env.SALIK_READ_ENABLED==="true" || process.env.SALIK_FINANCIAL_INGEST_ENABLED==="true") && !tarsAccount?.enabled) continue;
      companiesPolled += 1;
      jobsEnqueued += await enqueueSvc.enqueueScheduledCompanyPull(company.id, company.code);
    }

    const contractChecks = await enqueueReviewClosedContractFines();
    return { companiesPolled, jobsEnqueued, contractChecks };
  }

  return { runTarsFinesCycle };
}