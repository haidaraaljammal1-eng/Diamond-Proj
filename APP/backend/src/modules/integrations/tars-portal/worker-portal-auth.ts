import type { PrismaClient, TarsPortalKind } from "@prisma/client";
import type { Tx } from "src/lib/db/transaction";
import { AppError } from "src/lib/errors/app-error";
import { ErrorCode } from "src/constants/error-codes";

type Db = PrismaClient | Tx;

/** Worker may read/write portal secrets only while it holds the company lease or an active job lock. */
export async function assertWorkerAuthorizedForPortalAccount(
  prisma: Db,
  input: { companyId: number; portal: TarsPortalKind; workerId: string },
): Promise<void> {
  const now = new Date();
  const account = await prisma.tarsPortalAccount.findUnique({
    where: { companyId_portal: { companyId: input.companyId, portal: input.portal } },
    select: { leaseOwner: true, leaseExpiresAt: true },
  });
  if (
    account?.leaseOwner === input.workerId &&
    account.leaseExpiresAt &&
    account.leaseExpiresAt.getTime() > now.getTime()
  ) {
    return;
  }

  const running = await prisma.tarsPortalJob.findFirst({
    where: {
      companyId: input.companyId,
      portal: input.portal,
      status: "RUNNING",
      lockedBy: input.workerId,
    },
    select: { id: true },
  });
  if (running) return;

  throw new AppError({
    code: ErrorCode.FORBIDDEN,
    message: "Worker is not authorized for this portal account",
    context: { reason: "worker_portal_account_unauthorized" },
  });
}