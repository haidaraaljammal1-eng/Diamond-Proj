import type { PrismaClient, TarsPortalKind } from "@prisma/client";

/** Integration-only: a fresh worker egress result so non-egress jobs stay claimable. */
export async function seedFreshPortalEgress(
  prisma: PrismaClient,
  companyId: number,
  portal: TarsPortalKind,
  workerId = "integration-seed",
): Promise<void> {
  await prisma.tarsPortalAccount.update({
    where: { companyId_portal: { companyId, portal } },
    data: {
      egressConfig: {
        lastCheckedAt: new Date().toISOString(),
        lastSuccessAt: new Date().toISOString(),
        lastWorkerId: workerId,
        lastErrorCode: null,
      },
    },
  });
}
