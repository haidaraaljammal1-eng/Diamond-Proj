import type { FastifyInstance } from "fastify";
import type { Prisma, PrismaClient, TarsPortalJob } from "@prisma/client";
import { runFlowForJob } from "src/tars-worker/flows";
import type { PortalFlowContext } from "src/tars-worker/flows/flow-context";
import { classifyPortalJobError } from "src/tars-worker/retry";
import type { TarsWorkerTransport } from "src/tars-worker/transport/transport";
import type { NotifyService } from "src/plugins/notifications";
import type { LoginOtpSource } from "src/tars-worker/login-otp-source";
import {
  recordFinesSyncError,
  syncKindForPullJob,
} from "src/modules/integrations/tars-portal/fines/fines.sync-state";

export interface WorkerRunnerOptions {
  transport: TarsWorkerTransport;
  workerId: string;
  prisma?: PrismaClient;
  app?: FastifyInstance;
  notify?: NotifyService;
  otpSource?: LoginOtpSource;
  log?: (msg: string, meta?: Record<string, unknown>) => void;
}

export function createWorkerRunner(opts: WorkerRunnerOptions) {
  const log = opts.log ?? (() => undefined);

  async function processJob(job: TarsPortalJob): Promise<void> {
    const beat = await opts.transport.heartbeat(job.id, opts.workerId);
    if (!beat) {
      log("heartbeat lost", { jobId: job.id });
      return;
    }

    try {
      const flowCtx: PortalFlowContext = {
        transport: opts.transport,
        workerId: opts.workerId,
        prisma: opts.prisma,
        app: opts.app,
        notify: opts.notify,
        otpSource: opts.otpSource,
      };
      const outcome = await runFlowForJob(job, flowCtx);
      if (outcome.errorCode) {
        const retry = classifyPortalJobError(outcome.errorCode) === "retry";
        const syncKind = syncKindForPullJob(job.kind);
        if (syncKind && opts.prisma) {
          await recordFinesSyncError(opts.prisma, job.companyId, syncKind, outcome.errorCode);
        }
        await opts.transport.fail({
          jobId: job.id,
          workerId: opts.workerId,
          attempt: job.attempt,
          errorCode: outcome.errorCode,
          retry,
        });
        return;
      }

      await opts.transport.complete({
        jobId: job.id,
        workerId: opts.workerId,
        attempt: job.attempt,
        result: outcome.result as Prisma.InputJsonValue,
        evidenceKey: outcome.evidenceKey ?? null,
      });
    } catch (err) {
      log("flow threw", { jobId: job.id, error: err instanceof Error ? err.name : "unknown" });
      const syncKind = syncKindForPullJob(job.kind);
      if (syncKind && opts.prisma) {
        await recordFinesSyncError(opts.prisma, job.companyId, syncKind, "NETWORK_ERROR");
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