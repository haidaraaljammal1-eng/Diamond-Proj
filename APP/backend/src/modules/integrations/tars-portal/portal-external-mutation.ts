import { portalGloballyEnabled } from "./portal-active.cache";
import { PORTAL_JOB_STALE_MS } from "./portal-job.constants";
import type { Prisma, PrismaClient, TarsPortalJob } from "@prisma/client";
import type { Tx } from "src/lib/db/transaction";

export const PORTAL_UNKNOWN_OUTCOME = "UNKNOWN_OUTCOME" as const;

export type PortalSubmissionIntent = {
  phase: string;
  recordedAt: string;
  contractNumber?: string | null;
};

export async function findExistingPortalRentalDid(
  db: PrismaClient | Tx,
  contractId: string,
): Promise<string | null> {
  const integration = await db.tarsContractIntegration.findUnique({
    where: { contractId },
    select: { externalRentalDid: true },
  });
  return integration?.externalRentalDid?.trim() || null;
}

export async function findPortalRentalDidByContractNumber(
  db: PrismaClient | Tx,
  companyId: number,
  contractNumber: string,
): Promise<string | null> {
  const contract = await db.contract.findFirst({
    where: { companyId, contractNumber },
    select: {
      tarsIntegration: { select: { externalRentalDid: true } },
    },
  });
  return contract?.tarsIntegration?.externalRentalDid?.trim() || null;
}

export async function persistPortalSubmissionIntent(
  db: PrismaClient | Tx,
  jobId: string,
  workerId: string,
  intent: Omit<PortalSubmissionIntent, "recordedAt"> & { recordedAt?: string },
): Promise<void> {
  const job = await db.tarsPortalJob.findUnique({
    where: { id: jobId },
    select: { payload: true, updatedAt: true, companyId:true, portal:true, lockedBy:true, kind:true },
  });
  if (!job || readPortalSubmissionIntent(job)?.phase === intent.phase) throw new Error("Missing or previously armed job");
  if (!portalGloballyEnabled() || job.lockedBy !== workerId || job.kind !== intent.phase+"_RENTAL" ||
      !await db.tarsPortalAccount.findFirst({where:{companyId:job.companyId,portal:job.portal,
        enabled:true,leaseOwner:workerId,leaseExpiresAt:{gt:new Date()}}})) {
    throw new Error("Portal disabled or lease invalid");
  }
  const payload =
    job.payload && typeof job.payload === "object" && !Array.isArray(job.payload)
      ? (job.payload as Record<string, unknown>)
      : {};
  const next: Prisma.InputJsonValue = {
    ...payload,
    submissionIntent: {
      phase: intent.phase,
      contractNumber: intent.contractNumber ?? null,
      recordedAt: intent.recordedAt ?? new Date().toISOString(),
    } satisfies PortalSubmissionIntent,
  };
  await db.tarsPortalJob.update({
    where: { id: jobId, updatedAt: job.updatedAt, lockedBy:workerId, status:{in:["RUNNING","WAITING_OTP"]}, heartbeatAt:{gt:new Date(Date.now()-PORTAL_JOB_STALE_MS)} },
    data: { payload: next },
  });
}

export function readPortalSubmissionIntent(
  job: Pick<TarsPortalJob, "payload">,
): PortalSubmissionIntent | null {
  const payload = job.payload;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const raw = (payload as Record<string, unknown>).submissionIntent;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  if (typeof row.phase !== "string" || typeof row.recordedAt !== "string") return null;
  return {
    phase: row.phase,
    recordedAt: row.recordedAt,
    contractNumber: typeof row.contractNumber === "string" ? row.contractNumber : null,
  };
}

const MUTATION_PHASES = new Set([
  "CREATE",
  "UPDATE",
  "RETURN",
  "SETTLE",
  "CANCEL",
]);

export async function armExternalMutation(
  ctx: {
    prisma?: PrismaClient;
    workerId: string;
    transport: {
      recordSubmissionIntent?(
        jobId: string,
        workerId: string,
        input: { phase: string; contractNumber?: string | null },
      ): Promise<void>;
    };
  },
  job: TarsPortalJob,
  phase: string,
  contractNumber: string | null,
): Promise<typeof PORTAL_UNKNOWN_OUTCOME | "ARMED"> {
  if (!MUTATION_PHASES.has(phase)) {
    throw new Error(`unsupported mutation phase ${phase}`);
  }
  // Submission intent is phase-scoped: a prior intent only blocks re-arming
  // the same mutation phase, so a job whose submit response was lost fails
  // closed (UNKNOWN_OUTCOME) instead of double-submitting to the portal.
  const priorIntent = readPortalSubmissionIntent(job);
  if (priorIntent && priorIntent.phase === phase) return PORTAL_UNKNOWN_OUTCOME;
  if (ctx.prisma) {
    await persistPortalSubmissionIntent(ctx.prisma, job.id, ctx.workerId, { phase, contractNumber });
  } else {
    if (!ctx.transport.recordSubmissionIntent) throw new Error("Missing submission intent transport");
    await ctx.transport.recordSubmissionIntent(job.id, ctx.workerId, {
      phase,
      contractNumber,
    });
  }
  const prior =
    job.payload && typeof job.payload === "object" && !Array.isArray(job.payload)
      ? (job.payload as Record<string, unknown>)
      : {};
  job.payload = {
    ...prior,
    submissionIntent: {
      phase,
      contractNumber,
      recordedAt: new Date().toISOString(),
    },
  } as TarsPortalJob["payload"];
  return "ARMED";
}

export function portalMutationOutcomeAfterSubmit(
  job: Pick<TarsPortalJob, "payload">,
): typeof PORTAL_UNKNOWN_OUTCOME | "NETWORK_ERROR" {
  if (readPortalSubmissionIntent(job)) return PORTAL_UNKNOWN_OUTCOME;
  return "NETWORK_ERROR";
}