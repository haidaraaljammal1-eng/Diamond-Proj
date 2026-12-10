import type { PrismaClient, TarsFineSyncKind, TarsPortalJobKind } from "@prisma/client";

export function syncKindForPullJob(kind: TarsPortalJobKind): TarsFineSyncKind | null {
  if (kind === "PULL_SALIK") return "SALIK";
  if (kind === "PULL_FINES") return "FINES";
  return null;
}

export async function recordFinesSyncError(
  prisma: PrismaClient,
  companyId: number,
  syncKind: TarsFineSyncKind,
  errorCode: string,
): Promise<void> {
  await prisma.tarsFineSyncState.upsert({
    where: { companyId_kind: { companyId, kind: syncKind } },
    create: {
      companyId,
      kind: syncKind,
      lastErrorCode: errorCode,
    },
    update: {
      lastErrorCode: errorCode,
    },
  });
}