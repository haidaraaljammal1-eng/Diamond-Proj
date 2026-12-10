import type { Prisma, PrismaClient } from "@prisma/client";
import type { Tx } from "src/lib/db/transaction";
import {
  decryptTarsPortalPayload,
  encryptTarsPortalPayload,
} from "src/modules/integrations/tars-portal/tars-portal-crypto";

type Db = PrismaClient | Tx;

const OTP_TTL_MS = 3 * 60_000;

type JobPayload = Record<string, unknown>;

function asPayload(value: unknown): JobPayload {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as JobPayload;
  }
  return {};
}

export async function storeJobRenterOtp(prisma: Db, jobId: string, code: string): Promise<Date> {
  const job = await prisma.tarsPortalJob.findUniqueOrThrow({
    where: { id: jobId },
    select: { payload: true },
  });
  const expiresAt = new Date(Date.now() + OTP_TTL_MS);
  const base = asPayload(job.payload);
  await prisma.tarsPortalJob.update({
    where: { id: jobId },
    data: {
      payload: {
        ...base,
        renterOtpEncrypted: encryptTarsPortalPayload(code),
        renterOtpExpiresAt: expiresAt.toISOString(),
      } as Prisma.InputJsonValue,
    },
  });
  return expiresAt;
}

export async function consumeJobRenterOtp(prisma: Db, jobId: string): Promise<string | null> {
  const job = await prisma.tarsPortalJob.findUnique({
    where: { id: jobId },
    select: { payload: true },
  });
  if (!job) return null;
  const base = asPayload(job.payload);
  const encrypted = typeof base.renterOtpEncrypted === "string" ? base.renterOtpEncrypted : null;
  const expiresRaw = typeof base.renterOtpExpiresAt === "string" ? base.renterOtpExpiresAt : null;
  if (!encrypted || !expiresRaw) return null;
  const expiresAt = new Date(expiresRaw);
  if (expiresAt.getTime() <= Date.now()) {
    await clearJobRenterOtp(prisma, jobId);
    return null;
  }
  const next = { ...base };
  delete next.renterOtpEncrypted;
  delete next.renterOtpExpiresAt;
  await prisma.tarsPortalJob.update({
    where: { id: jobId },
    data: { payload: next as Prisma.InputJsonValue },
  });
  return decryptTarsPortalPayload(encrypted);
}

export async function clearJobRenterOtp(prisma: Db, jobId: string): Promise<void> {
  const job = await prisma.tarsPortalJob.findUnique({
    where: { id: jobId },
    select: { payload: true },
  });
  if (!job) return;
  const base = asPayload(job.payload);
  if (!base.renterOtpEncrypted && !base.renterOtpExpiresAt) return;
  const next = { ...base };
  delete next.renterOtpEncrypted;
  delete next.renterOtpExpiresAt;
  await prisma.tarsPortalJob.update({
    where: { id: jobId },
    data: { payload: next as Prisma.InputJsonValue },
  });
}