import type { AuthUser } from "src/lib/context/auth-context";
import { hasPermission } from "src/lib/context/auth-context";
import { PERMISSIONS } from "src/constants/permissions";
import { assertTarsCompanyAccess, assignedCompanies } from "./tars-portal-company-access";
import { readPortalSubmissionIntent } from "./portal-external-mutation";
import { workerRecentlySeen } from "./worker-presence";
import type { FastifyInstance } from "fastify";
import type { TarsPortalJobKind } from "@prisma/client";

import { AppError } from "src/lib/errors/app-error";
import { ErrorCode } from "src/constants/error-codes";
import { createPortalJobQueue } from "src/modules/integrations/tars-portal/portal-job.queue";
import { createTarsIntegrationService } from "src/modules/integrations/tars/tars.service";
import { TARS_CONTRACT_INCLUDE, mapCreateRentalInput } from "src/modules/integrations/tars/tars.mapper";

import {
  TARS_OFFICIAL_PROJECTION_KEYS,
  TARS_PROJECTION_KEYS,
} from "src/modules/integrations/tars/tars.constants";
import {
  evaluateTarsCloseEligibility,
  isReturnOperationInFlight,
} from "src/modules/integrations/tars/tars-close-eligibility";
import { portalGloballyEnabled } from "src/modules/integrations/tars-portal/portal-active.cache";
import { createTarsWorkflowOrchestrator } from "src/modules/integrations/tars/tars-workflow.orchestrator";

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
    const contractRow = await prisma.contract.findUnique({
      where: { id: contractId },
      select: {
        status: true,
        carIn: { select: { id: true } },
        contractNumber: true,
        manualTarsReference: true,
      },
    });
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
        result: true,
        payload: true,
        companyId: true,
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
        missing: string[];
        workerSilent: boolean;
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
      const fields = (job?.result as { missing?: unknown } | null)?.missing;
      operationDetails[key] = {
        missing:
          job?.status === "WAITING_INPUT" && Array.isArray(fields)
            ? fields
                .filter((v): v is string => typeof v === "string" && /^[a-zA-Z.]{2,64}$/.test(v))
                .slice(0, 40)
            : [],
        workerSilent: job?.status === "QUEUED" && !workerRecentlySeen(job.companyId),
        portalJobId: job?.id ?? null,
        status: job?.status ?? operations[key] ?? "NOT_STARTED",
        attempt: job?.attempt ?? 0,
        lastErrorCode: job?.errorCode ?? null,
        waitingFor:
          job?.status === "WAITING_OTP"
            ? (job.stage ?? "PORTAL_OTP")
            : job?.status === "WAITING_INPUT"
              ? (job.stage ?? "PORTAL_INPUT")
              : null,
        evidenceKey: job?.evidenceKey ?? null,
      };
    }
    const returnKey = TARS_PROJECTION_KEYS.RETURN_RENTAL;
    const createKey = TARS_PROJECTION_KEYS.CREATE_RENTAL;
    const returnJob = latestByKind.get("RETURN_RENTAL");
    const returnUncertain =
      returnJob?.errorCode === "UNKNOWN_OUTCOME" ||
      Boolean(returnJob && readPortalSubmissionIntent(returnJob));
    const returnOpStatuses = await prisma.tarsOperation.findMany({
      where: { contractId, operationType: "RETURN_RENTAL" },
      select: { status: true },
    });
    const returnInFlight = returnOpStatuses.some((op: { status: string }) =>
      isReturnOperationInFlight(op.status),
    );
    const closeEligibility = evaluateTarsCloseEligibility({
      portalEnabled: portalGloballyEnabled(),
      portalConfigured: base.configured,
      carInId: contractRow?.carIn?.id ?? null,
      externalRentalDid: base.externalRentalDid,
      manualTarsReference: contractRow?.manualTarsReference ?? null,
      returnRentalStatus: base.operations[returnKey],
      createRentalStatus: base.operations[createKey],
      returnInFlight,
      returnUncertain,
    });

    return {
      ...base,
      operationDetails,
      diamondContractStatus: contractRow?.status ?? null,
      externalAgreementStatus: closeEligibility.externalAgreementStatus,
      closeAction: {
        eligible: closeEligibility.eligible,
        ineligibleReasons: closeEligibility.reasons,
      },
    };
  }

  async function closeTarsAgreement(contractId: string, user: AuthUser, idempotencyKey: string) {
    const company = await loadContractCompany(contractId);
    await assertTarsCompanyAccess(prisma, user, company.companyId);
    if (!hasPermission(user, PERMISSIONS.TARS_OPERATE)) throw AppError.forbidden();
    return orchestrator.closeTarsAgreement(contractId, idempotencyKey);
  }

  async function retryOperation(
    contractId: string,
    operationType: string,
    user: AuthUser,
    input: { jobId: string; employeeName?: string },
  ) {
    const company = await loadContractCompany(contractId);
    await assertTarsCompanyAccess(prisma, user, company.companyId);
    const kind = OFFICIAL_KIND[operationType];
    const conflict = () =>
      new AppError({
        code: ErrorCode.VALIDATION_ERROR,
        message: "Cannot resume this job",
        statusCode: 409,
      });
    if (kind !== "CREATE_RENTAL") throw conflict();
    return prisma.$transaction(
      async (tx) => {
        const job = await tx.tarsPortalJob.findFirst({
          where: { contractId, companyId: company.companyId, kind, portal: "TARS" },
          orderBy: { createdAt: "desc" },
        });
        if (
          !job ||
          job.id !== input.jobId ||
          job.status !== "WAITING_INPUT" ||
          job.externalRentalDid ||
          job.errorCode === "UNKNOWN_OUTCOME" ||
          readPortalSubmissionIntent(job)
        )
          throw conflict();
        let patch: { payload?: object } = {};
        if (kind === "CREATE_RENTAL") {
          const row = await tx.contract.findUniqueOrThrow({
            where: { id: contractId, companyId: company.companyId },
            include: TARS_CONTRACT_INCLUDE,
          });
          if (row.status !== "ACTIVE" || row.contractNumber !== job.contractNumber) throw conflict();
          const employee = row.carOut?.performedBy;
          if (input.employeeName) {
            const missing = (job.result as { missing?: unknown } | null)?.missing;
            if (!Array.isArray(missing) || !missing.includes("employeeTarsName")) throw conflict();
            if (!hasPermission(user, PERMISSIONS.TARS_MANAGE) || !employee) throw AppError.forbidden();
            const companies = assignedCompanies(employee.id);
            if (companies.length !== 1 || companies[0] !== company.companyId) throw conflict();
            if (
              await tx.user.count({
                where: {
                  id: { not: employee.id },
                  tarsEmployeeName: { equals: input.employeeName, mode: "insensitive" },
                },
              })
            )
              throw conflict();
            const saved = await tx.user.updateMany({
              where: { id: employee.id, status: "ACTIVE", tarsEmployeeName: employee.tarsEmployeeName },
              data: { tarsEmployeeName: input.employeeName },
            });
            if (!saved.count) throw conflict();
            employee.tarsEmployeeName = input.employeeName;
          }
          const payload = mapCreateRentalInput(row);
          patch = { payload: payload as unknown as object };
        }
        const updated = await tx.tarsPortalJob.updateMany({
          where: { id: job.id, updatedAt: job.updatedAt, status: "WAITING_INPUT", lockedBy: null },
          data: { status: "QUEUED", stage: null, availableAt: new Date(), errorCode: null, ...patch },
        });
        if (!updated.count) throw conflict();
        return { portalJobId: job.id, queued: true };
      },
      { isolationLevel: "Serializable" },
    );
  }

  return {
    getIntegrationState,
    closeTarsAgreement,
    retryOperation,
    queue,
  };
}
