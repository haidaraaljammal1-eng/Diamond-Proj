import type { Prisma, TarsFineSyncKind, TarsPortalJob, TarsPortalKind } from "@prisma/client";
import { createPortalAccountService } from "src/modules/integrations/tars-portal/portal-account.service";
import { createPortalJobQueue } from "src/modules/integrations/tars-portal/portal-job.queue";
import { consumeJobRenterOtp } from "src/modules/integrations/tars-portal/portal-renter-otp";
import { clearLoginOtp } from "src/modules/integrations/tars-portal/portal-login-otp";
import { notifyTarsLoginOtpRequired } from "src/modules/integrations/tars-portal/portal-login-notify";
import { createLoginOtpSource } from "src/tars-worker/login-otp-source";
import type { PortalFlowContext } from "src/tars-worker/flows/flow-context";
import { createTarsFinesIngestService } from "src/modules/integrations/tars-portal/fines/fines.ingest";
import type { NormalizedRoadObservationInput } from "src/modules/road-liabilities/road-liability.types";
import { recordFinesSyncError } from "src/modules/integrations/tars-portal/fines/fines.sync-state";

import type { PortalAccountView } from "src/tars-worker/transport/portal-account-view";

export type { PortalAccountView };

export async function loadPortalAccountView(
  ctx: PortalFlowContext,
  companyId: number,
  portal: TarsPortalKind,
): Promise<PortalAccountView | null> {
  if (ctx.prisma) {
    const accounts = createPortalAccountService(ctx.prisma);
    const account = await accounts.getAccount(companyId, portal);
    if (!account) return null;
    const company = await ctx.prisma.operatingCompany.findUniqueOrThrow({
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
  }
  if (!ctx.transport.getPortalAccount) return null;
  return ctx.transport.getPortalAccount(companyId, portal, ctx.workerId);
}

export async function setPortalSessionStatus(
  ctx: PortalFlowContext,
  companyId: number,
  portal: TarsPortalKind,
  patch: {
    sessionStatus: string;
    lastFailureCode?: string | null;
    lastLoginAt?: Date | null;
    sessionExpiresAt?: Date | null;
  },
): Promise<void> {
  if (ctx.prisma) {
    const accounts = createPortalAccountService(ctx.prisma);
    await accounts.setSessionStatus(companyId, portal, {
      ...patch,
      sessionStatus: patch.sessionStatus as import("@prisma/client").TarsPortalSessionStatus,
    });
    return;
  }
  if (ctx.transport.setPortalSessionStatus) {
    await ctx.transport.setPortalSessionStatus(companyId, portal, ctx.workerId, {
      sessionStatus: patch.sessionStatus,
      lastFailureCode: patch.lastFailureCode,
      lastLoginAt: patch.lastLoginAt?.toISOString() ?? null,
      sessionExpiresAt: patch.sessionExpiresAt?.toISOString() ?? null,
    });
  }
}

export async function markJobWaitingOtp(
  ctx: PortalFlowContext,
  jobId: string,
  stage?: string | null,
): Promise<void> {
  if (ctx.prisma) {
    const queue = createPortalJobQueue(ctx.prisma);
    await queue.markWaitingOtp(jobId, ctx.workerId, stage);
    return;
  }
  if (ctx.transport.markWaitingOtp) {
    await ctx.transport.markWaitingOtp(jobId, ctx.workerId, stage);
  }
}

export async function pauseJobWaitingInput(
  ctx: PortalFlowContext,
  job: TarsPortalJob,
  input: {
    stage: string;
    externalRentalDid?: string | null;
    result: Prisma.InputJsonValue;
  },
): Promise<boolean> {
  if (ctx.prisma) {
    const queue = createPortalJobQueue(ctx.prisma);
    return queue.pauseWaitingInput(job.id, ctx.workerId, input);
  }
  if (ctx.transport.pauseWaitingInput) {
    return ctx.transport.pauseWaitingInput(job.id, ctx.workerId, input);
  }
  return false;
}

export async function pollRenterOtp(ctx: PortalFlowContext, jobId: string): Promise<string | null> {
  if (ctx.prisma) return consumeJobRenterOtp(ctx.prisma, jobId);
  if (ctx.transport.consumeRenterOtp) return ctx.transport.consumeRenterOtp(jobId, ctx.workerId);
  return null;
}

export async function loadExternalRentalDid(
  ctx: PortalFlowContext,
  contractId: string,
): Promise<string | null> {
  if (ctx.prisma) {
    const row = await ctx.prisma.tarsContractIntegration.findUnique({
      where: { contractId },
      select: { externalRentalDid: true },
    });
    return row?.externalRentalDid ?? null;
  }
  if (ctx.transport.getContractIntegration) {
    const row = await ctx.transport.getContractIntegration(contractId, ctx.workerId);
    return row?.externalRentalDid ?? null;
  }
  return null;
}

export async function ingestObservations(
  ctx: PortalFlowContext,
  input: {
    companyId: number;
    portal: TarsPortalKind;
    syncKind: TarsFineSyncKind;
    observations: NormalizedRoadObservationInput[];
    rejectedCount?: number;
  },
): Promise<Record<string, unknown>> {
  if (ctx.app) {
    const ingest = createTarsFinesIngestService(ctx.app);
    const stats = await ingest.ingestObservations(input);
    return stats as unknown as Record<string, unknown>;
  }
  if (ctx.transport.ingestObservations) {
    return ctx.transport.ingestObservations(ctx.workerId, input);
  }
  throw new Error("INGEST_UNAVAILABLE");
}

export async function notifyLoginOtpRequired(
  ctx: PortalFlowContext,
  job: TarsPortalJob,
  companyName: string,
): Promise<void> {
  if (ctx.prisma) {
    await notifyTarsLoginOtpRequired(ctx.prisma, ctx.notify, {
      companyId: job.companyId,
      portal: job.portal,
      jobId: job.id,
      companyName,
    });
    return;
  }
  if (ctx.transport.notifyLoginOtpRequired) {
    await ctx.transport.notifyLoginOtpRequired({
      workerId: ctx.workerId,
      jobId: job.id,
      companyId: job.companyId,
      portal: job.portal,
      companyName,
    });
  }
}

export async function waitForLoginOtp(
  ctx: PortalFlowContext,
  companyId: number,
  portal: TarsPortalKind,
  timeoutMs: number,
  pollIntervalMs: number,
): Promise<string | null> {
  if (ctx.prisma) {
    const source = ctx.otpSource ?? createLoginOtpSource(ctx.prisma);
    return source.waitForCode({ companyId, portal, timeoutMs, pollIntervalMs });
  }
  if (ctx.transport.waitLoginOtp) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const remaining = deadline - Date.now();
      const slice = Math.min(remaining, 25_000);
      const code = await ctx.transport.waitLoginOtp(
        companyId,
        portal,
        ctx.workerId,
        slice,
        pollIntervalMs,
      );
      if (code) return code;
    }
    return null;
  }
  return null;
}

export async function clearPortalLoginOtp(
  ctx: PortalFlowContext,
  companyId: number,
  portal: TarsPortalKind,
): Promise<void> {
  if (ctx.prisma) {
    await clearLoginOtp(ctx.prisma, companyId, portal).catch(() => undefined);
    return;
  }
  if (ctx.transport.clearLoginOtp) {
    await ctx.transport.clearLoginOtp(companyId, portal, ctx.workerId);
  }
}

export async function recordFlowFinesSyncError(
  ctx: PortalFlowContext,
  companyId: number,
  kind: TarsFineSyncKind,
  errorCode: string,
): Promise<void> {
  if (ctx.prisma) {
    await recordFinesSyncError(ctx.prisma, companyId, kind, errorCode);
    return;
  }
  if (ctx.transport.recordFinesSyncError) {
    await ctx.transport.recordFinesSyncError(companyId, kind, errorCode, ctx.workerId);
  }
}