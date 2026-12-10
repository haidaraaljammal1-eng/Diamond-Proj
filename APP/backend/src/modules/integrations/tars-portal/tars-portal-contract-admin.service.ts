import type { FastifyInstance } from "fastify";
import type { TarsPortalJobKind } from "@prisma/client";
import type { TarsOperationTypeKey } from "src/modules/integrations/tars/tars.constants";
import { AppError } from "src/lib/errors/app-error";
import { ErrorCode } from "src/constants/error-codes";
import { createPortalJobQueue } from "src/modules/integrations/tars-portal/portal-job.queue";
import { storeJobRenterOtp } from "src/modules/integrations/tars-portal/portal-renter-otp";
import { createTarsIntegrationService } from "src/modules/integrations/tars/tars.service";
import { createTarsWorkflowOrchestrator } from "src/modules/integrations/tars/tars-workflow.orchestrator";
import { TARS_OFFICIAL_PROJECTION_KEYS } from "src/modules/integrations/tars/tars.constants";

const RETRYABLE_JOB = new Set(["FAILED", "WAITING_OTP", "WAITING_INPUT"]);

const OFFICIAL_KIND: Record<string, TarsPortalJobKind> = {
  CREATE_RENTAL: "CREATE_RENTAL",
  UPDATE_RENTAL: "UPDATE_RENTAL",
  RETURN_RENTAL: "RETURN_RENTAL",
  SETTLE_RENTAL: "SETTLE_RENTAL",
  CANCEL_RENTAL: "CANCEL_RENTAL",
};

export function createTarsPortalContractAdminService(app: FastifyInstance) {
  const prisma = app.prisma;
  const integration = createTarsIntegrationService(app);
  const orchestrator = createTarsWorkflowOrchestrator(app);
  const queue = createPortalJobQueue(prisma);

  async function loadContractCompany(contractId: string) {
    const row = await prisma.contract.findUnique({
      where: { id: contractId },
      select: { id: true, companyId: true, contractNumber: true },
    });
    if (!row) {
      throw new AppError({
        code: ErrorCode.NOT_FOUND,
        message: "Contract not found",
        statusCode: 404,
      });
    }
    return row;
  }

  async function getIntegrationState(contractId: string) {
    const base = await integration.getIntegrationState(contractId);
    const jobs = await prisma.tarsPortalJob.findMany({
      where: { contractId },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: {
        id: true,
        kind: true,
        status: true,
        stage: true,
        attempt: true,
        errorCode: true,
        evidenceKey: true,
        operationId: true,
      },
    });
    const latestByKind = new Map<string, (typeof jobs)[number]>();
    for (const job of jobs) {
      if (!latestByKind.has(job.kind)) latestByKind.set(job.kind, job);
    }
    const operations = { ...base.operations } as Record<string, string>;
    const operationDetails: Record<
      string,
      {
        portalJobId: string | null;
        status: string;
        attempt: number;
        lastErrorCode: string | null;
        waitingFor: string | null;
        evidenceKey: string | null;
      }
    > = {};
    for (const [opType, key] of Object.entries(TARS_OFFICIAL_PROJECTION_KEYS)) {
      const job = latestByKind.get(opType);
      operationDetails[key] = {
        portalJobId: job?.id ?? null,
        status: job?.status ?? operations[key] ?? "NOT_STARTED",
        attempt: job?.attempt ?? 0,
        lastErrorCode: job?.errorCode ?? null,
        waitingFor:
          job?.status === "WAITING_OTP"
            ? job.stage ?? "PORTAL_OTP"
            : job?.status === "WAITING_INPUT"
              ? job.stage ?? "PORTAL_INPUT"
              : null,
        evidenceKey: job?.evidenceKey ?? null,
      };
    }
    return { ...base, operationDetails };
  }

  async function requestRenterOtp(contractId: string) {
    const contract = await loadContractCompany(contractId);
    const job = await prisma.tarsPortalJob.findFirst({
      where: {
        contractId,
        kind: "CREATE_RENTAL",
        status: "WAITING_OTP",
        stage: "RENTER_OTP",
      },
      orderBy: { updatedAt: "desc" },
    });
    if (!job) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: "No portal job is waiting for renter OTP",
        statusCode: 409,
      });
    }
    return { jobId: job.id, contractId: contract.id };
  }

  async function verifyRenterOtp(contractId: string, code: string) {
    const job = await prisma.tarsPortalJob.findFirst({
      where: {
        contractId,
        kind: "CREATE_RENTAL",
        status: "WAITING_OTP",
        stage: "RENTER_OTP",
      },
      orderBy: { updatedAt: "desc" },
    });
    if (!job) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: "No portal job is waiting for renter OTP",
        statusCode: 409,
      });
    }
    const expiresAt = await storeJobRenterOtp(prisma, job.id, code);
    return { jobId: job.id, expiresAt };
  }

  async function retryOperation(
    contractId: string,
    operationType: string,
    idempotencyKey: string,
  ) {
    const kind = OFFICIAL_KIND[operationType];
    if (!kind) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: "Unsupported TARS operation retry",
        statusCode: 400,
      });
    }
  const job = await prisma.tarsPortalJob.findFirst({
      where: { contractId, kind },
      orderBy: { createdAt: "desc" },
    });
    if (!job || !RETRYABLE_JOB.has(job.status)) {
      throw new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: "Operation is not in a retryable state",
        statusCode: 409,
      });
    }
    if (job.status === "WAITING_OTP" || job.status === "WAITING_INPUT") {
      await prisma.tarsPortalJob.update({
        where: { id: job.id },
        data: { status: "QUEUED", availableAt: new Date(), errorCode: null },
      });
      return { portalJobId: job.id, queued: true };
    }
    return orchestrator.executeOperation(contractId, operationType as TarsOperationTypeKey, {
      idempotencyKey,
    });
  }

  return {
    getIntegrationState,
    requestRenterOtp,
    verifyRenterOtp,
    retryOperation,
    queue,
  };
}