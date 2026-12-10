import type { PrismaClient, TarsPortalKind } from "@prisma/client";
import type { Tx } from "src/lib/db/transaction";
import {
  decryptTarsPortalPayload,
  encryptTarsPortalPayload,
} from "src/modules/integrations/tars-portal/tars-portal-crypto";

type Db = PrismaClient | Tx;

const OTP_TTL_MS = 3 * 60_000;

export function loginOtpExpiryFromNow(now = new Date()): Date {
  return new Date(now.getTime() + OTP_TTL_MS);
}

export async function storeStaffLoginOtp(
  prisma: Db,
  companyId: number,
  portal: TarsPortalKind,
  code: string,
): Promise<Date> {
  const expiresAt = loginOtpExpiryFromNow();
  await prisma.tarsPortalAccount.update({
    where: { companyId_portal: { companyId, portal } },
    data: {
      loginOtpEncrypted: encryptTarsPortalPayload(code),
      loginOtpExpiresAt: expiresAt,
    },
  });
  return expiresAt;
}

async function readOtpRow(prisma: Db, companyId: number, portal: TarsPortalKind) {
  return prisma.tarsPortalAccount.findUnique({
    where: { companyId_portal: { companyId, portal } },
    select: { loginOtpEncrypted: true, loginOtpExpiresAt: true },
  });
}

export async function peekLoginOtp(
  prisma: Db,
  companyId: number,
  portal: TarsPortalKind,
): Promise<string | null> {
  const row = await readOtpRow(prisma, companyId, portal);
  if (!row?.loginOtpEncrypted || !row.loginOtpExpiresAt) return null;
  if (row.loginOtpExpiresAt.getTime() <= Date.now()) {
    await clearLoginOtp(prisma, companyId, portal);
    return null;
  }
  return decryptTarsPortalPayload(row.loginOtpEncrypted);
}

export async function consumeLoginOtp(
  prisma: Db,
  companyId: number,
  portal: TarsPortalKind,
): Promise<string | null> {
  const row = await readOtpRow(prisma, companyId, portal);
  if (!row?.loginOtpEncrypted || !row.loginOtpExpiresAt) return null;
  const now = Date.now();
  if (row.loginOtpExpiresAt.getTime() <= now) {
    await clearLoginOtp(prisma, companyId, portal);
    return null;
  }
  const cleared = await prisma.tarsPortalAccount.updateMany({
    where: {
      companyId,
      portal,
      loginOtpEncrypted: row.loginOtpEncrypted,
      loginOtpExpiresAt: { gt: new Date(now) },
    },
    data: { loginOtpEncrypted: null, loginOtpExpiresAt: null },
  });
  if (cleared.count !== 1) return null;
  return decryptTarsPortalPayload(row.loginOtpEncrypted);
}

export async function clearLoginOtp(prisma: Db, companyId: number, portal: TarsPortalKind): Promise<void> {
  await prisma.tarsPortalAccount.update({
    where: { companyId_portal: { companyId, portal } },
    data: { loginOtpEncrypted: null, loginOtpExpiresAt: null },
  });
}