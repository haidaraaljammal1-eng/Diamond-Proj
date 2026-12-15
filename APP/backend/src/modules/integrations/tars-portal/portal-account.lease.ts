import type { PrismaClient } from "@prisma/client";
import type { TarsPortalKind } from "@prisma/client";
import type { Tx } from "src/lib/db/transaction";

import { PORTAL_ACCOUNT_LEASE_TTL_MS } from "src/modules/integrations/tars-portal/portal-job.constants";

type Db = PrismaClient | Tx;

export async function tryAcquirePortalAccountLease(
  prisma: Db,
  input: { companyId: number; portal: TarsPortalKind; ownerToken: string; ttlMs?: number },
): Promise<boolean> {
  const ttlMs = input.ttlMs ?? PORTAL_ACCOUNT_LEASE_TTL_MS;
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    UPDATE tars_portal_accounts
    SET
      "leaseOwner" = ${input.ownerToken},
      "leaseExpiresAt" = NOW() + (${ttlMs}::double precision / 1000.0) * interval '1 second'
    WHERE "companyId" = ${input.companyId}
      AND portal = ${input.portal}::"TarsPortalKind"
      AND (
        "leaseExpiresAt" IS NULL
        OR "leaseExpiresAt" < NOW()
      )
    RETURNING id
  `;
  return rows.length > 0;
}

export async function releasePortalAccountLease(
  prisma: Db,
  input: { companyId: number; portal: TarsPortalKind; ownerToken: string },
): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    UPDATE tars_portal_accounts
    SET "loginOtpEncrypted" = NULL, "loginOtpExpiresAt" = NULL, "leaseOwner" = NULL, "leaseExpiresAt" = NULL
    WHERE "companyId" = ${input.companyId}
      AND portal = ${input.portal}::"TarsPortalKind"
      AND "leaseOwner" = ${input.ownerToken}
    RETURNING id
  `;
  return rows.length > 0;
}
