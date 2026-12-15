import type { PrismaClient, TarsPortalJob } from "@prisma/client";
import {
  isAcceptanceGrantRowActive,
  UAE_ACCEPTANCE_DEDUPE_PREFIX,
} from "src/modules/integrations/tars/uae-acceptance-grant.service";

type GrantDb = Pick<PrismaClient, "tarsUaeAcceptanceGrant">;

export async function validateAcceptanceJobForClaim(
  prisma: GrantDb,
  job: Pick<TarsPortalJob, "companyId" | "kind" | "dedupeKey" | "payload">,
  deviceId: string,
): Promise<boolean> {
  if (!job.dedupeKey.startsWith(UAE_ACCEPTANCE_DEDUPE_PREFIX)) return false;
  const grantId = (job.payload as { acceptanceGrantId?: string }).acceptanceGrantId;
  if (typeof grantId !== "string") return false;
  const row = await prisma.tarsUaeAcceptanceGrant.findUnique({ where: { id: grantId } });
  if (!row || !isAcceptanceGrantRowActive(row)) return false;
  if (row.companyId !== job.companyId || row.deviceId !== deviceId) return false;
  return row.operations.includes(job.kind);
}