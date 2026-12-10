import type { PrismaClient } from "@prisma/client";
import { createPortalJobQueue } from "src/modules/integrations/tars-portal/portal-job.queue";
import { portalGloballyEnabled } from "src/modules/integrations/tars-portal/portal-active.cache";
import { resolvePortalBaseUrl } from "src/modules/integrations/tars-portal/portal-base-url";

const EGRESS_KIND = "EGRESS_CHECK" as const;
const HOURLY_MS = 60 * 60 * 1000;

let lastScheduledAt = 0;
let scheduleInFlight: Promise<number> | null = null;

export async function enqueuePortalEgressChecks(prisma: PrismaClient): Promise<number> {
  if (!portalGloballyEnabled()) return 0;
  const queue = createPortalJobQueue(prisma);
  const accounts = await prisma.tarsPortalAccount.findMany({
    where: { enabled: true },
    select: {
      companyId: true,
      portal: true,
      company: { select: { code: true } },
    },
  });
  let enqueued = 0;
  for (const account of accounts) {
    const baseUrl = resolvePortalBaseUrl(account.company.code);
    if (!baseUrl) continue;
    const hourBucket = new Date().toISOString().slice(0, 13);
    await queue.enqueue({
      companyId: account.companyId,
      portal: account.portal,
      kind: EGRESS_KIND,
      dedupeKey: `EGRESS:${account.companyId}:${account.portal}:${hourBucket}`,
      payload: { portalBaseUrl: baseUrl },
    });
    enqueued += 1;
  }
  return enqueued;
}

/** Startup + hourly egress probe scheduling (does not block unrelated portal jobs). */
export async function runPortalEgressMaintenanceIfDue(
  prisma: PrismaClient,
  force = false,
): Promise<number> {
  const now = Date.now();
  if (!force && now - lastScheduledAt < HOURLY_MS) return 0;
  if (scheduleInFlight) return scheduleInFlight;
  scheduleInFlight = enqueuePortalEgressChecks(prisma)
    .then((count) => {
      lastScheduledAt = Date.now();
      return count;
    })
    .finally(() => {
      scheduleInFlight = null;
    });
  return scheduleInFlight;
}

export function resetPortalEgressSchedulerForTests(): void {
  lastScheduledAt = 0;
  scheduleInFlight = null;
}