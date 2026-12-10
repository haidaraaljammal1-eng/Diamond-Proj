import type { Prisma, TarsPortalJob } from "@prisma/client";
import { runFlowForJob } from "src/tars-worker/flows";
import { classifyPortalJobError } from "src/tars-worker/retry";
import type { TarsWorkerTransport } from "src/tars-worker/transport/transport";

export interface WorkerRunnerOptions {
  transport: TarsWorkerTransport;
  workerId: string;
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
      const outcome = await runFlowForJob(job);
      if (outcome.errorCode) {
        const retry = classifyPortalJobError(outcome.errorCode) === "retry";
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