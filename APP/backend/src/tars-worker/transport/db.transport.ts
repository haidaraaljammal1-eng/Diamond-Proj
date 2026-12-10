import type { FastifyInstance } from "fastify";
import { createPortalAccountService } from "src/modules/integrations/tars-portal/portal-account.service";
import { createPortalJobQueue } from "src/modules/integrations/tars-portal/portal-job.queue";
import { releasePortalAccountLease } from "src/modules/integrations/tars-portal/portal-account.lease";
import type { TarsWorkerTransport } from "src/tars-worker/transport/transport";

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
      const row = await queue.complete(input.jobId, input.workerId, input.result, {
        evidenceKey: input.evidenceKey,
      });
      if (row) {
        await releasePortalAccountLease(prisma, {
          companyId: row.companyId,
          portal: row.portal,
          ownerToken: input.workerId,
        });
      }
      return Boolean(row);
    },
    fail: async (input) => {
      const row = await queue.fail(input.jobId, input.workerId, {
        errorCode: input.errorCode,
        retry: input.retry,
      });
      if (row && row.status !== "RUNNING") {
        await releasePortalAccountLease(prisma, {
          companyId: row.companyId,
          portal: row.portal,
          ownerToken: input.workerId,
        });
      }
      return Boolean(row);
    },
    getAccountSecrets: async (companyId, portal) => accounts.getCredentials(companyId, portal),
    getSession: (companyId, portal) => accounts.loadSession(companyId, portal),
    putSession: (companyId, portal, storageStateJson) =>
      accounts.saveSession(companyId, portal, storageStateJson),
  };
}