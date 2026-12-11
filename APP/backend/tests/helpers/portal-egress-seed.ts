import type { PrismaClient, TarsPortalKind } from "@prisma/client";

/** Integration-only: a fresh worker egress result so non-egress jobs stay claimable. */
export async function seedFreshPortalEgress(
  prisma: PrismaClient,
  companyId: number,
  portal: TarsPortalKind,
): Promise<void> {
  await prisma.tarsPortalAccount.update({
    where: { companyId_portal: { companyId, portal } },
    data: {
      egressConfig: {
        lastSuccessAt: new Date().toISOString(),
        lastWorkerId: "integration-seed",
        lastErrorCode: null,
      },
    },
  });
}
