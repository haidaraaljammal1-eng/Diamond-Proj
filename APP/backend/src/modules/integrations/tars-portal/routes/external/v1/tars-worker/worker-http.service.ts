import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import type { Prisma } from "@prisma/client";
import type { TarsPortalKind } from "@prisma/client";
import { env } from "src/config/env";
import { createPortalJobQueue } from "src/modules/integrations/tars-portal/portal-job.queue";
import { createPortalAccountService } from "src/modules/integrations/tars-portal/portal-account.service";
import { releasePortalAccountLease } from "src/modules/integrations/tars-portal/portal-account.lease";
import { assertWorkerAuthorizedForPortalAccount } from "src/modules/integrations/tars-portal/worker-portal-auth";
import { classifyPortalJobError } from "src/tars-worker/retry";
import { syncPortalJobToTarsOperation } from "src/modules/integrations/tars-portal/portal-job-operation.sync";
import { createTarsFinesCycle } from "src/modules/integrations/tars-portal/fines/tars-fines.cycle";
import { createTarsLifecycleCycle } from "src/modules/integrations/tars/tars-lifecycle.cycle";

const idempotentComplete = new Set<string>();
const idempotentFail = new Set<string>();

export function createTarsWorkerHttpService(app: FastifyInstance) {
  const prisma = app.prisma;
  const queue = createPortalJobQueue(prisma);
  const accounts = createPortalAccountService(prisma);

  return {
    async claim(workerId: string) {
      const job = await queue.claimNext(workerId);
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
      const key = `${input.jobId}:${input.attempt}`;
      if (idempotentComplete.has(key)) return { ok: true, deduped: true };
      const row = await queue.complete(
        input.jobId,
        input.workerId,
        input.attempt,
        input.result,
        { evidenceKey: input.evidenceKey },
      );
      if (row) {
        idempotentComplete.add(key);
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
      const key = `${input.jobId}:${input.attempt}`;
      if (idempotentFail.has(key)) return { ok: true, deduped: true };
      const retry =
        input.retry ??
        classifyPortalJobError(input.errorCode) === "retry";
      const row = await queue.fail(input.jobId, input.workerId, input.attempt, {
        errorCode: input.errorCode,
        retry,
        evidenceKey: input.evidenceKey,
      });
      if (row && row.status !== "RUNNING") {
        idempotentFail.add(key);
        await syncPortalJobToTarsOperation(prisma, row);
        await releasePortalAccountLease(prisma, {
          companyId: row.companyId,
          portal: row.portal,
          ownerToken: input.workerId,
        });
      }
      return { ok: Boolean(row) };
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
      const dir = path.join(env.FILE_STORAGE_DIR, "tars-evidence", input.evidenceKey);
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
  };
}