import { beginLoginChallenge } from "./portal-login-otp";
import type {
  Prisma,
  PrismaClient,
  TarsPortalJob,
  TarsPortalJobKind,
  TarsPortalKind,
} from "@prisma/client";
import { Prisma as PrismaNs } from "@prisma/client";
import type { Tx } from "src/lib/db/transaction";
import { withTransaction } from "src/lib/db/transaction";
import {
  releasePortalAccountLease,
  tryAcquirePortalAccountLease,
} from "src/modules/integrations/tars-portal/portal-account.lease";
import {
  PORTAL_ACCOUNT_LEASE_TTL_MS,
  PORTAL_JOB_DEFAULT_MAX_ATTEMPTS,
  PORTAL_JOB_STALE_MS,
  portalJobBackoffMs,
} from "src/modules/integrations/tars-portal/portal-job.constants";
import { isPortalClaimEnvironmentReady } from "src/modules/integrations/tars-portal/portal-claim.policy";
import { readPortalSubmissionIntent } from "src/modules/integrations/tars-portal/portal-external-mutation";
import { validateAcceptanceJobForClaim } from "src/modules/integrations/tars/uae-acceptance-claim";

export interface EnqueuePortalJobInput {
  companyId: number;
  portal: TarsPortalKind;
  kind: TarsPortalJobKind;
  dedupeKey: string;
  payload: Prisma.InputJsonValue;
  stage?: string | null;
  contractId?: string | null;
  contractNumber?: string | null;
  externalRentalDid?: string | null;
  operationId?: string | null;
  availableAt?: Date;
  maxAttempts?: number;
}

export function isPortalJobDedupeConflict(error: unknown): boolean {
  return error instanceof PrismaNs.PrismaClientKnownRequestError && error.code === "P2002";
}

export function createPortalJobQueue(prisma: PrismaClient) {
  async function enqueue(input: EnqueuePortalJobInput): Promise<TarsPortalJob> {
    try {
      return await prisma.tarsPortalJob.create({
        data: {
          companyId: input.companyId,
          portal: input.portal,
          kind: input.kind,
          stage: input.stage ?? null,
          dedupeKey: input.dedupeKey,
          payload: input.payload,
          contractId: input.contractId ?? null,
          contractNumber: input.contractNumber ?? null,
          externalRentalDid: input.externalRentalDid ?? null,
          operationId: input.operationId ?? null,
          availableAt: input.availableAt ?? new Date(),
          maxAttempts: input.maxAttempts ?? PORTAL_JOB_DEFAULT_MAX_ATTEMPTS,
        },
      });
    } catch (error) {
      if (isPortalJobDedupeConflict(error)) {
        return prisma.tarsPortalJob.findUniqueOrThrow({
          where: { dedupeKey: input.dedupeKey },
        });
      }
      throw error;
    }
  }

  async function releaseStaleJobs(tx: Tx, now = new Date()): Promise<number> {
    const staleBefore = new Date(now.getTime() - PORTAL_JOB_STALE_MS);
    const stale = await tx.tarsPortalJob.findMany({
      where: {
        status: { in: ["RUNNING", "WAITING_OTP"] },
        OR: [
          { heartbeatAt: { lt: staleBefore } },
          { heartbeatAt: null, lockedAt: { lt: staleBefore } },
        ],
      },
      select: {
        id: true,
        status: true,
        companyId: true,
        portal: true,
        lockedBy: true,
        updatedAt: true,
        attempt: true,
        maxAttempts: true,
        payload: true,
        kind: true,
      },
    });
    let released = 0;
    for (const job of stale) {
      const uncertain = Boolean(readPortalSubmissionIntent(job));
      const interrupted = job.status === "WAITING_OTP" || job.kind === "LOGIN";
      const terminal = interrupted || uncertain || job.attempt + 1 >= job.maxAttempts;
      const changed = await tx.tarsPortalJob.updateMany({
        where: { id: job.id, updatedAt: job.updatedAt },
        data: terminal
          ? {
              status: "FAILED",
              errorCode: uncertain
                ? "UNKNOWN_OUTCOME"
                : interrupted
                  ? "AUTH_INTERRUPTED"
                  : "STALE_LOCK",
              lockedBy: null,
              lockedAt: null,
              heartbeatAt: null,
              attempt: { increment: 1 },
            }
          : {
              status: "QUEUED",
              lockedBy: null,
              lockedAt: null,
              heartbeatAt: null,
              attempt: { increment: 1 },
              availableAt: new Date(now.getTime() + portalJobBackoffMs(job.attempt + 1)),
            },
      });
      if (changed.count && interrupted)
        await tx.tarsPortalAccount.updateMany({
          where: { companyId: job.companyId, portal: job.portal, leaseOwner: job.lockedBy },
          data: {
            loginOtpEncrypted: null,
            loginOtpExpiresAt: null,
            sessionStatus: "ERROR",
            lastFailureCode: "AUTH_INTERRUPTED",
            leaseOwner: null,
            leaseExpiresAt: null,
          },
        });
      released += changed.count;
    }
    return released;
  }

  async function claimNext(
    workerId: string,
    scope: {
      demoCompany?: number;
      acceptanceCompany?: number;
      acceptanceDeviceId?: string;
    } = {},
  ): Promise<TarsPortalJob | null> {
    const demoCompany = scope.demoCompany ?? null;
    const acceptanceCompany = scope.acceptanceCompany ?? null;
    const acceptanceDeviceId = scope.acceptanceDeviceId ?? null;
    if (!isPortalClaimEnvironmentReady()) return null;
    return withTransaction(prisma, async (tx) => {
      const now = new Date();
      await releaseStaleJobs(tx, now);
      const rows = await tx.$queryRaw<TarsPortalJob[]>`
        UPDATE tars_portal_jobs AS j
        SET
          status = 'RUNNING'::"TarsPortalJobStatus",
          "lockedBy" = ${workerId},
          "lockedAt" = ${now},
          "heartbeatAt" = ${now},
          "updatedAt" = ${now}
        WHERE j.id = (
          SELECT q.id
          FROM tars_portal_jobs q
          WHERE q.status = 'QUEUED'::"TarsPortalJobStatus"
            AND (
              (${demoCompany}::int IS NOT NULL AND q."companyId" = ${demoCompany} AND q.portal = 'TARS' AND q.kind IN ('LOGIN','EGRESS_CHECK','CREATE_RENTAL','UPDATE_RENTAL','RETURN_RENTAL','SETTLE_RENTAL','CANCEL_RENTAL','PULL_FINES') AND q."dedupeKey" LIKE 'uae-demo:%')
              OR (
                ${acceptanceCompany}::int IS NOT NULL
                AND ${acceptanceDeviceId}::uuid IS NOT NULL
                AND q."companyId" = ${acceptanceCompany}
                AND q.portal = 'TARS'
                AND q.kind IN ('LOGIN','EGRESS_CHECK','LOOKUP_AGREEMENT')
                AND q."dedupeKey" LIKE 'uae-accept:%'
                AND (q.payload->>'acceptanceGrantId') IS NOT NULL
                AND EXISTS (
                  SELECT 1 FROM tars_uae_acceptance_grants g
                  WHERE g.id = (q.payload->>'acceptanceGrantId')::uuid
                    AND g."companyId" = q."companyId"
                    AND g."deviceId" = ${acceptanceDeviceId}::uuid
                    AND g.purpose = 'READ_ONLY_ACCEPTANCE'
                    AND g."revokedAt" IS NULL
                    AND g."expiresAt" > ${now}
                    AND g.operations @> ARRAY[q.kind::text]
                )
              )
              OR (${demoCompany}::int IS NULL AND ${acceptanceCompany}::int IS NULL)
            )
            AND q."availableAt" <= ${now}
            AND NOT EXISTS (
              SELECT 1 FROM tars_portal_jobs r
              WHERE r."companyId" = q."companyId"
                AND r.portal = q.portal
                AND r.status IN ('RUNNING','WAITING_OTP')
            )
            AND EXISTS (
              SELECT 1 FROM tars_portal_accounts a
              WHERE a."companyId" = q."companyId"
                AND a.portal = q.portal
                AND a.enabled = true
            )
            AND (
              q.kind = 'EGRESS_CHECK'::"TarsPortalJobKind"
              OR EXISTS (
                -- Egress gating is worker-scoped and fail-closed: only the
                -- claiming worker's own latest successful probe (within 2h)
                -- unlocks non-probe jobs; a later failed probe clears
                -- lastSuccessAt / sets lastErrorCode and blocks immediately.
                SELECT 1 FROM tars_portal_accounts a3
                WHERE a3."companyId" = q."companyId"
                  AND a3.portal = q.portal
                  AND a3.enabled = true
                  AND a3."egressConfig" IS NOT NULL
                  AND (a3."egressConfig"->>'lastSuccessAt') IS NOT NULL
                  AND (a3."egressConfig"->>'lastErrorCode') IS NULL
                  AND (a3."egressConfig"->>'lastWorkerId') = ${workerId}
                  AND (EXTRACT(EPOCH FROM (a3."egressConfig"->>'lastSuccessAt')::timestamptz) * 1000)
                    > ${now.getTime() - 2 * 60 * 60 * 1000}
              )
            )
          ORDER BY q."availableAt" ASC, q."createdAt" ASC
          LIMIT 1
          FOR UPDATE SKIP LOCKED
        )
        RETURNING j.*;
      `;
      const claimed = rows[0];
      if (!claimed) return null;
      if (
        acceptanceCompany &&
        acceptanceDeviceId &&
        claimed.dedupeKey.startsWith("uae-accept:") &&
        !(await validateAcceptanceJobForClaim(tx, claimed, acceptanceDeviceId))
      ) {
        await tx.tarsPortalJob.update({
          where: { id: claimed.id },
          data: {
            status: "QUEUED",
            lockedBy: null,
            lockedAt: null,
            heartbeatAt: null,
            availableAt: new Date(now.getTime() + portalJobBackoffMs(claimed.attempt)),
          },
        });
        return null;
      }
      const leased = await tryAcquirePortalAccountLease(tx, {
        companyId: claimed.companyId,
        portal: claimed.portal,
        ownerToken: workerId,
      });
      if (!leased) {
        await tx.tarsPortalJob.update({
          where: { id: claimed.id },
          data: {
            status: "QUEUED",
            lockedBy: null,
            lockedAt: null,
            heartbeatAt: null,
            availableAt: new Date(now.getTime() + portalJobBackoffMs(claimed.attempt)),
          },
        });
        return null;
      }
      return claimed;
    });
  }

  async function heartbeat(jobId: string, workerId: string): Promise<boolean> {
    const now = new Date();
    return withTransaction(prisma, async (tx) => {
      const match = {
        id: jobId,
        lockedBy: workerId,
        heartbeatAt: { gt: new Date(now.getTime() - PORTAL_JOB_STALE_MS) },
        status: { in: ["RUNNING", "WAITING_OTP"] },
      } satisfies Prisma.TarsPortalJobWhereInput;
      const job = await tx.tarsPortalJob.findFirst({
        where: match,
        select: { companyId: true, portal: true },
      });
      if (!job) return false;
      const renewed = await tx.tarsPortalAccount.updateMany({
        where: { ...job, enabled: true, leaseOwner: workerId, leaseExpiresAt: { gt: now } },
        data: { leaseExpiresAt: new Date(now.getTime() + PORTAL_ACCOUNT_LEASE_TTL_MS) },
      });
      if (!renewed.count) return false;
      return (
        (await tx.tarsPortalJob.updateMany({ where: match, data: { heartbeatAt: now } })).count === 1
      );
    });
  }

  function markWaitingOtp(jobId: string, workerId: string, destination?: string) {
    return beginLoginChallenge(prisma, jobId, workerId, destination);
  }

  async function pauseWaitingInput(
    jobId: string,
    workerId: string,
    input: {
      result: Prisma.InputJsonValue;
      stage: string;
      externalRentalDid?: string | null;
    },
  ): Promise<boolean> {
    const row = await prisma.tarsPortalJob.findFirst({
      where: {
        id: jobId,
        lockedBy: workerId,
        heartbeatAt: { gt: new Date(Date.now() - PORTAL_JOB_STALE_MS) },
        status: { in: ["RUNNING", "WAITING_OTP"] },
      },
      select: { id: true, companyId: true, portal: true },
    });
    if (!row) return false;
    await prisma.tarsPortalJob.update({
      where: {
        id: jobId,
        lockedBy: workerId,
        heartbeatAt: { gt: new Date(Date.now() - PORTAL_JOB_STALE_MS) },
        status: { in: ["RUNNING", "WAITING_OTP"] },
      },
      data: {
        status: "WAITING_INPUT",
        stage: input.stage,
        result: input.result,
        externalRentalDid: input.externalRentalDid ?? undefined,
        lockedBy: null,
        lockedAt: null,
        heartbeatAt: null,
      },
    });
    await releasePortalAccountLease(prisma, {
      companyId: row.companyId,
      portal: row.portal,
      ownerToken: workerId,
    });
    return true;
  }

  async function complete(
    jobId: string,
    workerId: string,
    expectedAttempt: number,
    result: Prisma.InputJsonValue,
    patch?: { evidenceKey?: string | null },
  ): Promise<TarsPortalJob | null> {
    const row = await prisma.tarsPortalJob.findFirst({
      where: {
        id: jobId,
        lockedBy: workerId,
        heartbeatAt: { gt: new Date(Date.now() - PORTAL_JOB_STALE_MS) },
        status: { in: ["RUNNING", "WAITING_OTP"] },
        attempt: expectedAttempt,
      },
    });
    if (!row) return null;
    return prisma.tarsPortalJob.update({
      where: {
        id: jobId,
        lockedBy: workerId,
        heartbeatAt: { gt: new Date(Date.now() - PORTAL_JOB_STALE_MS) },
        status: { in: ["RUNNING", "WAITING_OTP"] },
      },
      data: {
        status: "SUCCEEDED",
        result,
        errorCode: null,
        lockedBy: null,
        lockedAt: null,
        heartbeatAt: null,
        evidenceKey: patch?.evidenceKey ?? row.evidenceKey,
      },
    });
  }

  async function fail(
    jobId: string,
    workerId: string,
    expectedAttempt: number,
    input: { errorCode: string; retry: boolean; evidenceKey?: string | null },
  ): Promise<TarsPortalJob | null> {
    const row = await prisma.tarsPortalJob.findFirst({
      where: {
        id: jobId,
        lockedBy: workerId,
        heartbeatAt: { gt: new Date(Date.now() - PORTAL_JOB_STALE_MS) },
        status: { in: ["RUNNING", "WAITING_OTP"] },
        attempt: expectedAttempt,
      },
    });
    if (!row) return null;
    if (readPortalSubmissionIntent(row))
      input = { ...input, retry: false, errorCode: "UNKNOWN_OUTCOME" };
    const nextAttempt = row.attempt + 1;
    const terminal =
      row.status === "WAITING_OTP" ||
      row.kind === "LOGIN" ||
      !input.retry ||
      nextAttempt >= row.maxAttempts;
    const evidenceKey = input.evidenceKey !== undefined ? input.evidenceKey : row.evidenceKey;
    return prisma.tarsPortalJob.update({
      where: {
        id: jobId,
        lockedBy: workerId,
        heartbeatAt: { gt: new Date(Date.now() - PORTAL_JOB_STALE_MS) },
        status: { in: ["RUNNING", "WAITING_OTP"] },
      },
      data: terminal
        ? {
            status: "FAILED",
            errorCode: input.errorCode,
            attempt: nextAttempt,
            lockedBy: null,
            lockedAt: null,
            heartbeatAt: null,
            evidenceKey,
          }
        : {
            status: "QUEUED",
            errorCode: input.errorCode,
            attempt: nextAttempt,
            lockedBy: null,
            lockedAt: null,
            evidenceKey,
            heartbeatAt: null,
            availableAt: new Date(Date.now() + portalJobBackoffMs(nextAttempt)),
          },
    });
  }

  return {
    enqueue,
    claimNext,
    heartbeat,
    markWaitingOtp,
    pauseWaitingInput,
    complete,
    fail,
    releaseStaleJobs,
  };
}
