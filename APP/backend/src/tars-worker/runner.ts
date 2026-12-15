import type { FastifyInstance } from "fastify";
import type { Prisma, PrismaClient, TarsPortalJob } from "@prisma/client";
import { runFlowForJob } from "src/tars-worker/flows";
import type { PortalFlowContext } from "src/tars-worker/flows/flow-context";
import { classifyPortalJobError } from "src/tars-worker/retry";
import type { TarsWorkerTransport } from "src/tars-worker/transport/transport";
import type { NotifyService } from "src/plugins/notifications";
import type { LoginOtpSource } from "src/tars-worker/login-otp-source";
import { syncKindForPullJob } from "src/modules/integrations/tars-portal/fines/fines.sync-state";
import {
  syncPortalJobPartialRentalDid,
  syncPortalJobToTarsOperation,
} from "src/modules/integrations/tars-portal/portal-job-operation.sync";
import { pauseJobWaitingInput, recordFlowFinesSyncError } from "src/tars-worker/portal-flow-runtime";
import { assertPortalEnabledBeforeMutation } from "src/modules/integrations/tars-portal/portal-claim.policy";
import { isPortalEgressVerified } from "src/modules/integrations/tars-portal/portal-egress.state";

export interface WorkerRunnerOptions {
  transport: TarsWorkerTransport;
  workerId: string;
  boundDeviceId?: string;
  prisma?: PrismaClient;
  app?: FastifyInstance;
  notify?: NotifyService;
  otpSource?: LoginOtpSource;
  log?: (msg: string, meta?: Record<string, unknown>) => void;
}

export function createWorkerRunner(opts: WorkerRunnerOptions) {
  const log = opts.log ?? (() => undefined);

  async function processJob(job: TarsPortalJob): Promise<void> {
    if (opts.prisma) {
      const gate = await assertPortalEnabledBeforeMutation(opts.prisma, job);
      if (!gate.ok) {
        await opts.transport.fail({
          jobId: job.id,
          workerId: opts.workerId,
          attempt: job.attempt,
          errorCode: gate.errorCode,
          retry: false,
        });
        return;
      }
      if (job.kind !== "EGRESS_CHECK") {
        const account = await opts.prisma.tarsPortalAccount.findUnique({
          where: { companyId_portal: { companyId: job.companyId, portal: job.portal } },
          select: { egressConfig: true },
        });
        if (!isPortalEgressVerified(account?.egressConfig, Date.now(), opts.workerId)) {
          await opts.transport.fail({
            jobId: job.id,
            workerId: opts.workerId,
            attempt: job.attempt,
            errorCode: "EGRESS_BLOCKED",
            retry: true,
          });
          return;
        }
      }
    }

    const beat = await opts.transport.heartbeat(job.id, opts.workerId);
    if (!beat) {
      log("heartbeat lost", { jobId: job.id });
      return;
    }

    try {
      const flowCtx: PortalFlowContext = {
        transport: opts.transport,
        workerId: opts.workerId,
        boundDeviceId: opts.boundDeviceId,
        prisma: opts.prisma,
        app: opts.app,
        notify: opts.notify,
        otpSource: opts.otpSource,
      };
      // Only one renewal may be in flight. Drain it before any terminal write.
      let pending: Promise<void> | undefined;
      let lost = false;
      const timer = setInterval(() => {
        if (pending || lost) return;
        pending = opts.transport.heartbeat(job.id, opts.workerId)
          .then(ok => { lost = !ok; }, () => { lost = true; })
          .finally(() => { pending = undefined; });
      }, 30_000);
      const outcome = await runFlowForJob(job, flowCtx).finally(async () => {
        clearInterval(timer);
        await pending;
      });
      if (lost) return;
      if (outcome.pauseInput) {
        const paused = await pauseJobWaitingInput(flowCtx, job, {
          stage: outcome.pauseInput.stage,
          externalRentalDid: outcome.pauseInput.externalRentalDid ?? null,
          result: outcome.result as Prisma.InputJsonValue,
        });
        if (paused && outcome.pauseInput.externalRentalDid && opts.prisma && job.operationId) {
          await syncPortalJobPartialRentalDid(opts.prisma, {
            operationId: job.operationId,
            externalRentalDid: outcome.pauseInput.externalRentalDid,
          });
        }
        return;
      }
      if (outcome.errorCode) {
        const retry = classifyPortalJobError(outcome.errorCode) === "retry";
        const syncKind = syncKindForPullJob(job.kind);
        if (syncKind) {
          await recordFlowFinesSyncError(flowCtx, job.companyId, syncKind, outcome.errorCode);
        }
        await opts.transport.fail({
          jobId: job.id,
          workerId: opts.workerId,
          attempt: job.attempt,
          errorCode: outcome.errorCode,
          retry,
          evidenceKey: outcome.evidenceKey ?? null,
        });
        if (opts.prisma) {
          const row = await opts.prisma.tarsPortalJob.findUnique({ where: { id: job.id } });
          if (row) await syncPortalJobToTarsOperation(opts.prisma, row);
        }
        return;
      }

      const accepted = await opts.transport.complete({
        jobId: job.id,
        workerId: opts.workerId,
        attempt: job.attempt,
        result: outcome.result as Prisma.InputJsonValue,
        evidenceKey: outcome.evidenceKey ?? null,
      });
      if (!accepted) return;
      if (opts.prisma) {
        const row = await opts.prisma.tarsPortalJob.findUnique({ where: { id: job.id } });
        if (row) await syncPortalJobToTarsOperation(opts.prisma, row);
      }
    } catch (err) {
      log("flow threw", { jobId: job.id, error: err instanceof Error ? err.name : "unknown" });
      const flowCtx: PortalFlowContext = {
        transport: opts.transport,
        workerId: opts.workerId,
        boundDeviceId: opts.boundDeviceId,
        prisma: opts.prisma,
        app: opts.app,
        notify: opts.notify,
        otpSource: opts.otpSource,
      };
      const syncKind = syncKindForPullJob(job.kind);
      if (syncKind) {
        await recordFlowFinesSyncError(flowCtx, job.companyId, syncKind, "NETWORK_ERROR");
      }
      await opts.transport.fail({
        jobId: job.id,
        workerId: opts.workerId,
        attempt: job.attempt,
        errorCode: "NETWORK_ERROR",
        retry: true,
      });
    }
  }

  async function runOnce(): Promise<boolean> {
    const { job } = await opts.transport.claim(opts.workerId);
    if (!job) return false;
    await processJob(job);
    return true;
  }

  return { runOnce, processJob };
}