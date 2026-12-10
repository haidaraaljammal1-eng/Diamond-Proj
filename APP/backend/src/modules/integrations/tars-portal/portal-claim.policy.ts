import type { PrismaClient, TarsPortalJob } from "@prisma/client";
import { portalGloballyEnabled } from "src/modules/integrations/tars-portal/portal-active.cache";
import { createPortalAccountService } from "src/modules/integrations/tars-portal/portal-account.service";
import { portalJobBackoffMs } from "src/modules/integrations/tars-portal/portal-job.constants";
import type { Tx } from "src/lib/db/transaction";
import { TarsPortalErrorCode } from "src/modules/integrations/tars-portal/tars-portal.errors";

/** SQL fragment: only queue rows whose company portal account is enabled. */
export const PORTAL_CLAIM_ACCOUNT_ENABLED_SQL = `
  AND EXISTS (
    SELECT 1 FROM tars_portal_accounts a
    WHERE a."companyId" = q."companyId"
      AND a.portal = q.portal
      AND a.enabled = true
  )
`;

export function isPortalClaimEnvironmentReady(): boolean {
  return portalGloballyEnabled();
}

export async function isPortalAccountEnabledForJob(
  prisma: PrismaClient | Tx,
  job: Pick<TarsPortalJob, "companyId" | "portal">,
): Promise<boolean> {
  if (!portalGloballyEnabled()) return false;
  const accounts = createPortalAccountService(prisma);
  const account = await accounts.getAccount(job.companyId, job.portal);
  return Boolean(account?.enabled);
}

/** Defer a single ineligible job without failing unrelated queued work. */
export async function deferPortalJobClaim(
  tx: Tx,
  jobId: string,
  attempt: number,
): Promise<void> {
  const now = new Date();
  await tx.tarsPortalJob.update({
    where: { id: jobId },
    data: {
      status: "QUEUED",
      lockedBy: null,
      lockedAt: null,
      heartbeatAt: null,
      availableAt: new Date(now.getTime() + portalJobBackoffMs(attempt + 1)),
    },
  });
}

export async function assertPortalEnabledBeforeMutation(
  prisma: PrismaClient | Tx,
  job: Pick<TarsPortalJob, "companyId" | "portal">,
): Promise<{ ok: true } | { ok: false; errorCode: string }> {
  if (!portalGloballyEnabled()) {
    return { ok: false, errorCode: TarsPortalErrorCode.SELECTOR_NOT_CONFIGURED };
  }
  const enabled = await isPortalAccountEnabledForJob(prisma, job);
  if (!enabled) {
    return { ok: false, errorCode: "PORTAL_ACCOUNT_DISABLED" };
  }
  return { ok: true };
}