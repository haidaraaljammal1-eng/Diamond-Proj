import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import type { Prisma } from "@prisma/client";
import type { TarsPortalKind } from "@prisma/client";
import { env } from "src/config/env";
import { AppError } from "src/lib/errors/app-error";
import { ErrorCode } from "src/constants/error-codes";
import { createPortalJobQueue } from "src/modules/integrations/tars-portal/portal-job.queue";
import { createPortalAccountService } from "src/modules/integrations/tars-portal/portal-account.service";
import { releasePortalAccountLease } from "src/modules/integrations/tars-portal/portal-account.lease";
import { assertWorkerAuthorizedForPortalAccount } from "src/modules/integrations/tars-portal/worker-portal-auth";
import { classifyPortalJobError } from "src/tars-worker/retry";
import {
  syncPortalJobPartialRentalDid,
  syncPortalJobToTarsOperation,
} from "src/modules/integrations/tars-portal/portal-job-operation.sync";
import { createTarsFinesCycle } from "src/modules/integrations/tars-portal/fines/tars-fines.cycle";
import { createTarsLifecycleCycle } from "src/modules/integrations/tars/tars-lifecycle.cycle";
import { clearLoginOtp } from "src/modules/integrations/tars-portal/portal-login-otp";
import { notifyTarsLoginOtpRequired } from "src/modules/integrations/tars-portal/portal-login-notify";
import { createTarsFinesIngestService } from "src/modules/integrations/tars-portal/fines/fines.ingest";
import { recordFinesSyncError } from "src/modules/integrations/tars-portal/fines/fines.sync-state";
import type { NormalizedRoadObservationInput } from "src/modules/road-liabilities/road-liability.types";
import { createStaffHandoffOtpSource } from "src/tars-worker/staff-handoff-otp-source";
import { recordPortalEgressResult } from "src/modules/integrations/tars-portal/portal-egress.state";
import { enqueuePortalEgressChecks } from "src/modules/integrations/tars-portal/portal-egress.scheduler";
import { persistPortalSubmissionIntent } from "src/modules/integrations/tars-portal/portal-external-mutation";
import { parseEvidenceKeyJobId } from "src/modules/integrations/tars-portal/routes/external/v1/tars-worker/evidence-key";

const idempotentComplete = new Set<string>();
const idempotentFail = new Set<string>();

/**
 * Evidence keys attached to a complete/fail must be confined to the evidence
 * namespace and bound to the job being closed.
 */
function assertConfinedEvidenceKey(evidenceKey: string | null | undefined, jobId: string): void {
  if (evidenceKey === null || evidenceKey === undefined) return;
  const ownerJobId = parseEvidenceKeyJobId(evidenceKey);
  if (!ownerJobId || ownerJobId !== jobId.toLowerCase()) {
    throw new AppError({
      code: ErrorCode.VALIDATION_ERROR,
      message: "Evidence key is not a confined, job-bound key",
      context: { reason: "evidence_key_rejected" },
    });
  }
}

export function createTarsWorkerHttpService(app: FastifyInstance) {
  const prisma = app.prisma;
  const queue = createPortalJobQueue(prisma);
  const accounts = createPortalAccountService(prisma);

  return {
    async claim(
      workerId: string,
      scope: {
        demoCompany?: number;
        acceptanceCompany?: number;
        acceptanceDeviceId?: string;
      } = {},
    ) {
      const job = await queue.claimNext(workerId, scope);
      return { job };
    },
    async heartbeat(jobId: string, workerId: string) {
      return { ok: await queue.heartbeat(jobId, workerId) };
    },
    async complete(input: {
      jobId: string;
      workerId: string;
      attempt: number;
      result: Prisma.InputJsonValue;
      evidenceKey?: string | null;
    }) {
      assertConfinedEvidenceKey(input.evidenceKey, input.jobId);
      const key = `${input.workerId}:${input.jobId}:${input.attempt}`;
      if (idempotentComplete.has(key)) return { ok: true, deduped: true };
      const row = await queue.complete(input.jobId, input.workerId, input.attempt, input.result, {
        evidenceKey: input.evidenceKey,
      });
      if (row) {
        idempotentComplete.add(key);
        if (row.kind === "EGRESS_CHECK") {
          const result = (input.result ?? {}) as { countryCode?: string; ok?: boolean };
          await recordPortalEgressResult(prisma, {
            companyId: row.companyId,
            portal: row.portal,
            workerId: input.workerId,
            ok: true,
            countryCode: result.countryCode ?? null,
          });
        }
        await syncPortalJobToTarsOperation(prisma, row);
        await releasePortalAccountLease(prisma, {
          companyId: row.companyId,
          portal: row.portal,
          ownerToken: input.workerId,
        });
      }
      return { ok: Boolean(row) };
    },
    async fail(input: {
      jobId: string;
      workerId: string;
      attempt: number;
      errorCode: string;
      retry?: boolean;
      evidenceKey?: string | null;
    }) {
      assertConfinedEvidenceKey(input.evidenceKey, input.jobId);
      const key = `${input.workerId}:${input.jobId}:${input.attempt}`;
      if (idempotentFail.has(key)) return { ok: true, deduped: true };
      const retry = input.retry ?? classifyPortalJobError(input.errorCode) === "retry";
      const row = await queue.fail(input.jobId, input.workerId, input.attempt, {
        errorCode: input.errorCode,
        retry,
        evidenceKey: input.evidenceKey,
      });
      if (row && row.status !== "RUNNING") {
        idempotentFail.add(key);
        if (row.kind === "EGRESS_CHECK") {
          await recordPortalEgressResult(prisma, {
            companyId: row.companyId,
            portal: row.portal,
            workerId: input.workerId,
            ok: false,
            errorCode: input.errorCode,
          });
        }
        await syncPortalJobToTarsOperation(prisma, row);
        await releasePortalAccountLease(prisma, {
          companyId: row.companyId,
          portal: row.portal,
          ownerToken: input.workerId,
        });
      }
      return { ok: Boolean(row) };
    },
    async scheduleEgressChecks() {
      return { enqueued: await enqueuePortalEgressChecks(prisma) };
    },
    async recordSubmissionIntent(input: {
      jobId: string;
      workerId: string;
      phase: string;
      contractNumber?: string | null;
    }) {
      const job = await prisma.tarsPortalJob.findUnique({
        where: { id: input.jobId },
        select: { id: true, lockedBy: true, companyId: true, portal: true },
      });
      if (!job || job.lockedBy !== input.workerId) return { ok: false };
      await assertWorkerAuthorizedForPortalAccount(prisma, {
        companyId: job.companyId,
        portal: job.portal,
        workerId: input.workerId,
      });
      await persistPortalSubmissionIntent(prisma, input.jobId, input.workerId, {
        phase: input.phase,
        contractNumber: input.contractNumber ?? null,
      });
      return { ok: true };
    },
    async runFinesCycle() {
      const cycle = createTarsFinesCycle(app);
      return cycle.runTarsFinesCycle();
    },
    async runLifecycleCycle() {
      const cycle = createTarsLifecycleCycle(app);
      return cycle.runTarsCycle();
    },
    async accountSecrets(companyId: number, portal: TarsPortalKind, workerId: string) {
      await assertWorkerAuthorizedForPortalAccount(prisma, { companyId, portal, workerId });
      const creds = await accounts.getCredentials(companyId, portal);
      if (!creds) return null;
      return creds;
    },
    async getSession(companyId: number, portal: TarsPortalKind, workerId: string) {
      await assertWorkerAuthorizedForPortalAccount(prisma, { companyId, portal, workerId });
      return { storageStateJson: await accounts.loadSession(companyId, portal) };
    },
    async putSession(
      companyId: number,
      portal: TarsPortalKind,
      storageStateJson: string,
      workerId: string,
    ) {
      await assertWorkerAuthorizedForPortalAccount(prisma, { companyId, portal, workerId });
      await accounts.saveSession(companyId, portal, storageStateJson);
      return { ok: true };
    },
    async evidence(input: {
      evidenceKey: string;
      workerId: string;
      html?: string;
      screenshotBase64?: string;
    }) {
      const jobId = parseEvidenceKeyJobId(input.evidenceKey);
      if (!jobId) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: "Evidence key is not a confined, job-bound key",
          context: { reason: "evidence_key_rejected" },
        });
      }
      // Bind the write to the job lease: only the worker currently holding
      // this job may store evidence under its key namespace.
      const job = await prisma.tarsPortalJob.findFirst({
        where: {
          id: jobId,
          lockedBy: input.workerId,
          status: { in: ["RUNNING", "WAITING_OTP"] },
        },
        select: { id: true },
      });
      if (!job) {
        throw new AppError({
          code: ErrorCode.FORBIDDEN,
          message: "Forbidden",
          context: { reason: "evidence_job_lease_required" },
        });
      }
      const root = path.resolve(env.FILE_STORAGE_DIR, "tars-evidence");
      const dir = path.resolve(root, input.evidenceKey);
      if (dir !== root && !dir.startsWith(`${root}${path.sep}`)) {
        throw new AppError({
          code: ErrorCode.VALIDATION_ERROR,
          message: "Evidence key is not a confined, job-bound key",
          context: { reason: "evidence_key_rejected" },
        });
      }
      await mkdir(dir, { recursive: true });
      if (input.html !== undefined) {
        await writeFile(path.join(dir, "page.html"), input.html, "utf8");
      }
      if (input.screenshotBase64) {
        await writeFile(
          path.join(dir, "screenshot.png"),
          Buffer.from(input.screenshotBase64, "base64"),
        );
      }
      return { ok: true, evidenceKey: input.evidenceKey };
    },
    async portalAccount(companyId: number, portal: TarsPortalKind, workerId: string) {
      await assertWorkerAuthorizedForPortalAccount(prisma, { companyId, portal, workerId });
      const account = await accounts.getAccount(companyId, portal);
      if (!account) return null;
      const company = await prisma.operatingCompany.findUniqueOrThrow({
        where: { id: companyId },
        select: { code: true, legalNameEn: true },
      });
      return {
        enabled: account.enabled,
        dryRun: account.dryRun,
        sessionStatus: account.sessionStatus,
        companyCode: company.code,
        legalNameEn: company.legalNameEn,
      };
    },
    async setPortalSessionStatus(
      companyId: number,
      portal: TarsPortalKind,
      workerId: string,
      patch: {
        sessionStatus: string;
        lastFailureCode?: string | null;
        lastLoginAt?: string | null;
        sessionExpiresAt?: string | null;
      },
    ) {
      await assertWorkerAuthorizedForPortalAccount(prisma, { companyId, portal, workerId });
      await accounts.setSessionStatus(companyId, portal, {
        sessionStatus: patch.sessionStatus as import("@prisma/client").TarsPortalSessionStatus,
        lastFailureCode: patch.lastFailureCode,
        lastLoginAt:
          patch.lastLoginAt === undefined
            ? undefined
            : patch.lastLoginAt
              ? new Date(patch.lastLoginAt)
              : null,
        sessionExpiresAt:
          patch.sessionExpiresAt === undefined
            ? undefined
            : patch.sessionExpiresAt
              ? new Date(patch.sessionExpiresAt)
              : null,
      });
      return { ok: true };
    },
    async markWaitingOtp(jobId: string, workerId: string, destination?: string) {
      return queue.markWaitingOtp(jobId, workerId, destination);
    },
    async pauseWaitingInput(
      jobId: string,
      workerId: string,
      input: {
        stage: string;
        externalRentalDid?: string | null;
        result: Prisma.InputJsonValue;
      },
    ) {
      const row = await prisma.tarsPortalJob.findFirst({ where: { id: jobId, lockedBy: workerId } });
      const paused = await queue.pauseWaitingInput(jobId, workerId, input);
      if (paused && row?.operationId && input.externalRentalDid) {
        await syncPortalJobPartialRentalDid(prisma, {
          operationId: row.operationId,
          externalRentalDid: input.externalRentalDid,
        });
      }
      if (paused && row) {
        await releasePortalAccountLease(prisma, {
          companyId: row.companyId,
          portal: row.portal,
          ownerToken: workerId,
        });
        const updated = await prisma.tarsPortalJob.findUnique({ where: { id: jobId } });
        if (updated) await syncPortalJobToTarsOperation(prisma, updated);
      }
      return { ok: paused };
    },
    async contractIntegration(contractId: string, workerId: string) {
      const job = await prisma.tarsPortalJob.findFirst({
        where: { lockedBy: workerId, contractId },
        select: { id: true },
      });
      if (!job) throw new AppError({ code: ErrorCode.FORBIDDEN, message: "Forbidden" });
      const row = await prisma.tarsContractIntegration.findUnique({
        where: { contractId },
        select: { externalRentalDid: true },
      });
      return { externalRentalDid: row?.externalRentalDid ?? null };
    },
    async ingestObservations(
      workerId: string,
      input: {
        companyId: number;
        portal: TarsPortalKind;
        syncKind: import("@prisma/client").TarsFineSyncKind;
        observations: NormalizedRoadObservationInput[];
        rejectedCount?: number;
      },
    ) {
      const running = await prisma.tarsPortalJob.findFirst({
        where: {
          companyId: input.companyId,
          portal: input.portal,
          lockedBy: workerId,
          status: "RUNNING",
        },
      });
      if (!running) {
        throw new AppError({ code: ErrorCode.FORBIDDEN, message: "Forbidden" });
      }
      const observations = input.observations.map((row) => ({
        ...row,
        occurredAt: row.occurredAt instanceof Date ? row.occurredAt : new Date(row.occurredAt),
        receivedAt:
          row.receivedAt instanceof Date || row.receivedAt == null
            ? row.receivedAt
            : new Date(row.receivedAt),
      }));
      const ingest = createTarsFinesIngestService(app);
      const stats = await ingest.ingestObservations({ ...input, observations });
      return stats;
    },
    async notifyLoginOtp(input: {
      workerId: string;
      jobId: string;
      companyId: number;
      portal: TarsPortalKind;
      companyName: string;
    }) {
      await notifyTarsLoginOtpRequired(prisma, app.notify, {
        companyId: input.companyId,
        portal: input.portal,
        jobId: input.jobId,
        companyName: input.companyName,
      });
      return { ok: true };
    },
    async waitLoginOtp(
      companyId: number,
      portal: TarsPortalKind,
      workerId: string,
      timeoutMs: number,
      pollIntervalMs: number,
      binding: { jobId: string; challengeId: string },
    ) {
      await assertWorkerAuthorizedForPortalAccount(prisma, { companyId, portal, workerId });
      const source = createStaffHandoffOtpSource(prisma);
      const code = await source.waitForCode({
        companyId,
        portal,
        binding: { ...binding, workerId },
        timeoutMs: Math.min(timeoutMs, 25_000),
        pollIntervalMs,
      });
      return { code };
    },
    async clearLoginOtpCode(
      companyId: number,
      portal: TarsPortalKind,
      workerId: string,
      binding: { jobId: string; challengeId: string },
    ) {
      await assertWorkerAuthorizedForPortalAccount(prisma, { companyId, portal, workerId });
      await clearLoginOtp(prisma, companyId, portal, {
        jobId: binding.jobId,
        challengeId: binding.challengeId,
        workerId,
      });
      return { ok: true };
    },
    async finesSyncError(
      companyId: number,
      kind: import("@prisma/client").TarsFineSyncKind,
      errorCode: string,
      workerId: string,
    ) {
      const running = await prisma.tarsPortalJob.findFirst({
        where: { companyId, lockedBy: workerId, status: "RUNNING" },
      });
      if (!running) return { ok: false };
      await recordFinesSyncError(prisma, companyId, kind, errorCode);
      return { ok: true };
    },
  };
}
