import type { PrismaClient, TarsPortalKind } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { AppError } from "src/lib/errors/app-error";
import { withTransaction } from "src/lib/db/transaction";
import { PORTAL_JOB_STALE_MS } from "./portal-job.constants";
import { decryptTarsPortalPayload, encryptTarsPortalPayload } from "./tars-portal-crypto";

export function loginOtpExpiryFromNow(now = new Date()): Date {
  return new Date(now.getTime() + 180_000);
}

export type OtpBinding = { jobId: string; challengeId: string; workerId: string };
type Challenge = OtpBinding & { destination?: string } & {
  companyId: number;
  portal: TarsPortalKind;
  attempt: number;
  state: "pending" | "verifying";
  code?: string;
};
function encode(c: Challenge) {
  return encryptTarsPortalPayload(JSON.stringify(c));
}
function decode(value: string | null): Challenge | null {
  if (!value) return null;
  try {
    const c = JSON.parse(decryptTarsPortalPayload(value));
    return c?.challengeId && c.jobId && c.workerId ? c : null;
  } catch {
    return null;
  }
}
function lease(workerId: string) {
  return { enabled: true, leaseOwner: workerId, leaseExpiresAt: { gt: new Date() } };
}
function owned(id: string, lockedBy: string) {
  return { id, lockedBy, heartbeatAt: { gt: new Date(Date.now() - PORTAL_JOB_STALE_MS) } };
}

export async function beginLoginChallenge(
  db: PrismaClient,
  jobId: string,
  workerId: string,
  destination?: string,
) {
  if (destination && !/^(SMS|Email)( \*{3}\d{2})?$/.test(destination)) throw AppError.forbidden();
  return withTransaction(db, async (tx) => {
    const job = await tx.tarsPortalJob.findFirst({
      where: { ...owned(jobId, workerId), status: "RUNNING" },
    });
    if (!job) throw AppError.forbidden();
    const { companyId, portal, attempt } = job;
    const challengeId = randomUUID();
    const expiresAt = loginOtpExpiryFromNow();
    const updated = await tx.tarsPortalAccount.updateMany({
      where: { companyId, portal, ...lease(workerId) },
      data: {
        sessionStatus: "WAITING_OTP",
        lastFailureCode: null,
        loginOtpExpiresAt: expiresAt,
        loginOtpEncrypted: encode({
          companyId,
          portal,
          attempt,
          jobId,
          workerId,
          challengeId,
          destination,
          state: "pending",
        }),
      },
    });
    if (
      updated.count !== 1 ||
      (
        await tx.tarsPortalJob.updateMany({
          where: { ...owned(jobId, workerId), attempt, status: "RUNNING" },
          data: { status: "WAITING_OTP" },
        })
      ).count !== 1
    )
      throw AppError.forbidden();
    return { challengeId, expiresAt: expiresAt.toISOString() };
  });
}

export async function currentChallenge(db: PrismaClient, companyId: number, portal: TarsPortalKind) {
  const row = await db.tarsPortalAccount.findUnique({
    where: { companyId_portal: { companyId, portal } },
    select: {
      loginOtpEncrypted: true,
      loginOtpExpiresAt: true,
      leaseOwner: true,
      leaseExpiresAt: true,
      enabled: true,
      sessionStatus: true,
    },
  });
  const c = decode(row?.loginOtpEncrypted ?? null);
  if (
    !row?.enabled ||
    row.sessionStatus !== "WAITING_OTP" ||
    !c ||
    c.companyId !== companyId ||
    c.portal !== portal ||
    row.leaseOwner !== c.workerId ||
    !row.leaseExpiresAt ||
    row.leaseExpiresAt.getTime() <= Date.now() ||
    !row.loginOtpExpiresAt ||
    row.loginOtpExpiresAt.getTime() <= Date.now()
  )
    return null;
  const job = await db.tarsPortalJob.findFirst({
    where: {
      ...owned(c.jobId, c.workerId),
      companyId,
      portal,
      attempt: c.attempt,
      status: "WAITING_OTP",
    },
    select: { id: true },
  });
  if (!job) return null;
  return {
    destination: c.destination ?? null,
    challengeId: c.challengeId,
    jobId: c.jobId,
    state: c.state,
    expiresAt: row.loginOtpExpiresAt.toISOString(),
  };
}

// Account lock serializes replacement, submission and consumption. Never return the envelope to staff.
async function exchange(
  db: PrismaClient,
  companyId: number,
  portal: TarsPortalKind,
  challengeId: string,
  action: { code: string } | { workerId: string; jobId: string; clear?: boolean },
) {
  return withTransaction(db, async (tx) => {
    await tx.$queryRaw`SELECT id FROM tars_portal_accounts WHERE "companyId"=${companyId} AND portal=${portal}::"TarsPortalKind" FOR UPDATE`;
    const row = await tx.tarsPortalAccount.findUnique({
      where: { companyId_portal: { companyId, portal } },
    });
    const c = decode(row?.loginOtpEncrypted ?? null);
    if (!row || !c || c.challengeId !== challengeId || c.companyId !== companyId || c.portal !== portal)
      return null;
    const staff = "code" in action;
    if (!staff && (action.jobId !== c.jobId || action.workerId !== c.workerId)) return null;
    const where = { companyId, portal, loginOtpEncrypted: row.loginOtpEncrypted };
    if (
      !row.loginOtpExpiresAt ||
      row.loginOtpExpiresAt.getTime() <= Date.now() ||
      (!staff && action.clear)
    ) {
      await tx.tarsPortalAccount.updateMany({
        where,
        data: { loginOtpEncrypted: null, loginOtpExpiresAt: null },
      });
      return null;
    }
    if (
      row.sessionStatus !== "WAITING_OTP" ||
      !row.enabled ||
      row.leaseOwner !== c.workerId ||
      !row.leaseExpiresAt ||
      row.leaseExpiresAt.getTime() <= Date.now()
    )
      return null;
    if (
      !(await tx.tarsPortalJob.findFirst({
        where: {
          ...owned(c.jobId, c.workerId),
          companyId,
          portal,
          attempt: c.attempt,
          status: "WAITING_OTP",
        },
        select: { id: true },
      }))
    )
      return null;
    if (staff) {
      if (c.state !== "pending" || c.code || !/^\d{4,10}$/.test(action.code)) return null;
      c.code = action.code;
      c.state = "verifying";
    } else if (!c.code || c.state !== "verifying") return null;
    const changed = await tx.tarsPortalAccount.updateMany({
      where: { ...where, ...lease(c.workerId), loginOtpExpiresAt: { gt: new Date() } },
      data: { loginOtpEncrypted: encode(staff ? c : { ...c, code: undefined }) },
    });
    if (changed.count !== 1) return null;
    return { expiresAt: row.loginOtpExpiresAt, code: staff ? null : c.code! };
  });
}
export async function storeStaffLoginOtp(
  db: PrismaClient,
  companyId: number,
  portal: TarsPortalKind,
  code: string,
  challengeId: string,
) {
  const result = await exchange(db, companyId, portal, challengeId, { code });
  if (!result) throw AppError.forbidden();
  return result.expiresAt;
}
export async function consumeLoginOtp(
  db: PrismaClient,
  companyId: number,
  portal: TarsPortalKind,
  binding: OtpBinding,
) {
  return (await exchange(db, companyId, portal, binding.challengeId, binding))?.code ?? null;
}
export async function clearLoginOtp(
  db: PrismaClient,
  companyId: number,
  portal: TarsPortalKind,
  binding: OtpBinding,
) {
  await exchange(db, companyId, portal, binding.challengeId, { ...binding, clear: true });
}
