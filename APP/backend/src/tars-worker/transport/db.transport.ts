import type { FastifyInstance } from "fastify";
import { createPortalAccountService } from "src/modules/integrations/tars-portal/portal-account.service";
import { createPortalJobQueue } from "src/modules/integrations/tars-portal/portal-job.queue";
import { releasePortalAccountLease } from "src/modules/integrations/tars-portal/portal-account.lease";
import { consumeJobRenterOtp } from "src/modules/integrations/tars-portal/portal-renter-otp";
import { createTarsFinesIngestService } from "src/modules/integrations/tars-portal/fines/fines.ingest";
import { recordFinesSyncError } from "src/modules/integrations/tars-portal/fines/fines.sync-state";
import { notifyTarsLoginOtpRequired } from "src/modules/integrations/tars-portal/portal-login-notify";
import { clearLoginOtp } from "src/modules/integrations/tars-portal/portal-login-otp";
import { createStaffHandoffOtpSource } from "src/tars-worker/staff-handoff-otp-source";
import type { TarsWorkerTransport } from "src/tars-worker/transport/transport";
import { recordPortalEgressResult } from "src/modules/integrations/tars-portal/portal-egress.state";
import { persistPortalSubmissionIntent } from "src/modules/integrations/tars-portal/portal-external-mutation";

export async function buildWorkerDbApp(): Promise<FastifyInstance> {
  process.env.SCHEDULER_ENABLED = "false";
  const { buildApp } = await import("src/app");
  return buildApp();
}

export function createDbWorkerTransport(app: FastifyInstance): TarsWorkerTransport {
  const prisma = app.prisma;
  const queue = createPortalJobQueue(prisma);
  const accounts = createPortalAccountService(prisma);

  return {
    claim: async (workerId) => ({ job: await queue.claimNext(workerId) }),
    heartbeat: (jobId, workerId) => queue.heartbeat(jobId, workerId),
    complete: async (input) => {
      const row = await queue.complete(
        input.jobId,
        input.workerId,
        input.attempt,
        input.result,
        { evidenceKey: input.evidenceKey },
      );
      if (row) {
        if (row.kind === "EGRESS_CHECK") {
          const result = (input.result ?? {}) as { countryCode?: string };
          await recordPortalEgressResult(prisma, {
            companyId: row.companyId,
            portal: row.portal,
            workerId: input.workerId,
            ok: true,
            countryCode: result.countryCode ?? null,
          });
        }
        await releasePortalAccountLease(prisma, {
          companyId: row.companyId,
          portal: row.portal,
          ownerToken: input.workerId,
        });
      }
      return Boolean(row);
    },
    fail: async (input) => {
      const row = await queue.fail(input.jobId, input.workerId, input.attempt, {
        errorCode: input.errorCode,
        retry: input.retry,
        evidenceKey: input.evidenceKey,
      });
      if (row && row.status !== "RUNNING") {
        if (row.kind === "EGRESS_CHECK") {
          await recordPortalEgressResult(prisma, {
            companyId: row.companyId,
            portal: row.portal,
            workerId: input.workerId,
            ok: false,
            errorCode: input.errorCode,
          });
        }
        await releasePortalAccountLease(prisma, {
          companyId: row.companyId,
          portal: row.portal,
          ownerToken: input.workerId,
        });
      }
      return Boolean(row);
    },
    getAccountSecrets: async (companyId, portal, workerId) => {
      const { assertWorkerAuthorizedForPortalAccount } = await import(
        "src/modules/integrations/tars-portal/worker-portal-auth"
      );
      await assertWorkerAuthorizedForPortalAccount(prisma, { companyId, portal, workerId });
      return accounts.getCredentials(companyId, portal);
    },
    getSession: async (companyId, portal, workerId) => {
      const { assertWorkerAuthorizedForPortalAccount } = await import(
        "src/modules/integrations/tars-portal/worker-portal-auth"
      );
      await assertWorkerAuthorizedForPortalAccount(prisma, { companyId, portal, workerId });
      return accounts.loadSession(companyId, portal);
    },
    putSession: async (companyId, portal, storageStateJson, workerId) => {
      const { assertWorkerAuthorizedForPortalAccount } = await import(
        "src/modules/integrations/tars-portal/worker-portal-auth"
      );
      await assertWorkerAuthorizedForPortalAccount(prisma, { companyId, portal, workerId });
      await accounts.saveSession(companyId, portal, storageStateJson);
    },
    getPortalAccount: async (companyId, portal, workerId) => {
      const { assertWorkerAuthorizedForPortalAccount } = await import(
        "src/modules/integrations/tars-portal/worker-portal-auth"
      );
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
    setPortalSessionStatus: async (companyId, portal, workerId, patch) => {
      const { assertWorkerAuthorizedForPortalAccount } = await import(
        "src/modules/integrations/tars-portal/worker-portal-auth"
      );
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
    },
    markWaitingOtp: (jobId, workerId, stage) => queue.markWaitingOtp(jobId, workerId, stage),
    pauseWaitingInput: (jobId, workerId, input) => queue.pauseWaitingInput(jobId, workerId, input),
    consumeRenterOtp: (jobId, workerId) =>
      prisma.tarsPortalJob.findFirst({ where: { id: jobId, lockedBy: workerId } }).then((job) =>
        job ? consumeJobRenterOtp(prisma, jobId) : Promise.resolve(null),
      ),
    getContractIntegration: async (contractId) => {
      const row = await prisma.tarsContractIntegration.findUnique({
        where: { contractId },
        select: { externalRentalDid: true },
      });
      return { externalRentalDid: row?.externalRentalDid ?? null };
    },
    ingestObservations: async (_workerId, input) => {
      const ingest = createTarsFinesIngestService(app);
      const stats = await ingest.ingestObservations(input);
      return stats as unknown as Record<string, unknown>;
    },
    notifyLoginOtpRequired: async (input) => {
      await notifyTarsLoginOtpRequired(prisma, app.notify, {
        companyId: input.companyId,
        portal: input.portal,
        jobId: input.jobId,
        companyName: input.companyName,
      });
    },
    waitLoginOtp: async (companyId, portal, workerId, timeoutMs, pollIntervalMs) => {
      const { assertWorkerAuthorizedForPortalAccount } = await import(
        "src/modules/integrations/tars-portal/worker-portal-auth"
      );
      await assertWorkerAuthorizedForPortalAccount(prisma, { companyId, portal, workerId });
      const source = createStaffHandoffOtpSource(prisma);
      return source.waitForCode({ companyId, portal, timeoutMs, pollIntervalMs });
    },
    clearLoginOtp: async (companyId, portal, workerId) => {
      const { assertWorkerAuthorizedForPortalAccount } = await import(
        "src/modules/integrations/tars-portal/worker-portal-auth"
      );
      await assertWorkerAuthorizedForPortalAccount(prisma, { companyId, portal, workerId });
      await clearLoginOtp(prisma, companyId, portal);
    },
    recordFinesSyncError: (companyId, kind, errorCode) =>
      recordFinesSyncError(prisma, companyId, kind, errorCode),
    recordSubmissionIntent: async (jobId, workerId, input) => {
      const job = await prisma.tarsPortalJob.findUnique({
        where: { id: jobId },
        select: { lockedBy: true },
      });
      if (!job || job.lockedBy !== workerId) return;
      await persistPortalSubmissionIntent(prisma, jobId, input);
    },
  };
}