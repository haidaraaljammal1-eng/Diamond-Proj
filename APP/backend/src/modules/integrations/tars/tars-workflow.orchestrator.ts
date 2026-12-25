import type { FastifyInstance } from "fastify";
import { AppError } from "src/lib/errors/app-error";
import type { TarsOperationTypeKey } from "src/modules/integrations/tars/tars.constants";
import { resolveTarsContractContext } from "src/modules/integrations/tars/tars-company.guard";
import { createTarsOtpService } from "src/modules/integrations/tars/tars-otp.service";
import { TARS_ERROR_REASONS, tarsError } from "src/modules/integrations/tars/tars.errors";
import { readCreateRentalJobPayload } from "src/modules/integrations/tars/tars-create-rental.payload";
import { notifyTarsCreateRentalAttention } from "src/modules/integrations/tars-portal/portal-create-rental-notify";
import { createTarsIntegrationService } from "src/modules/integrations/tars/tars.service";
import { evaluateTarsCloseEligibility } from "src/modules/integrations/tars/tars-close-eligibility";
import { portalGloballyEnabled } from "src/modules/integrations/tars-portal/portal-active.cache";
import {
  TARS_IDEMPOTENCY_SCOPE,
  TARS_PROJECTION_KEYS,
} from "src/modules/integrations/tars/tars.constants";
import { readPortalSubmissionIntent } from "src/modules/integrations/tars-portal/portal-external-mutation";
import type {
  TarsExecutionResult,
  TarsOtpPublicState,
} from "src/modules/integrations/tars/tars.types";

/**
 * Central TARS workflow orchestration. Domain routes and lifecycle handlers must
 * call this layer — not scatter provider calls across contracts, Car-Out, or
 * public pages.
 */
export function createTarsWorkflowOrchestrator(fastify: FastifyInstance) {
  const prisma = fastify.prisma;
  const integration = createTarsIntegrationService(fastify);
  const otp = createTarsOtpService(fastify);

  async function assertProviderReady(contractId: string) {
    const ctx = await resolveTarsContractContext(prisma, contractId);
    if (!ctx.provider.configured) throw tarsError.notConfigured();
    return ctx;
  }

  async function getIntegrationState(contractId: string) {
    await resolveTarsContractContext(prisma, contractId);
    return integration.getIntegrationState(contractId);
  }

  /** Staff-initiated external TARS closure — maps to RETURN_RENTAL + Car-In data. */
  async function closeTarsAgreement(
    contractId: string,
    idempotencyKey: string,
  ): Promise<TarsExecutionResult> {
    const ctx = await assertProviderReady(contractId);
    const base = await integration.getIntegrationState(contractId);
    const row = await prisma.contract.findUnique({
      where: { id: contractId },
      select: {
        carIn: { select: { id: true } },
        manualTarsReference: true,
      },
    });
    const returnKey = TARS_PROJECTION_KEYS.RETURN_RENTAL;
    const createKey = TARS_PROJECTION_KEYS.CREATE_RENTAL;
    const returnStatus = base.operations[returnKey];
    const createStatus = base.operations[createKey];

    const returnOps = await prisma.tarsOperation.findMany({
      where: { contractId, operationType: "RETURN_RENTAL" },
      select: { status: true },
    });
    const returnInFlight = returnOps.some((op: { status: string }) =>
      ["SUBMITTING", "PENDING_PROVIDER", "PROCESSING", "PENDING"].includes(op.status),
    );
    const latestReturnJob = await prisma.tarsPortalJob.findFirst({
      where: { contractId, kind: "RETURN_RENTAL", portal: "TARS" },
      orderBy: { createdAt: "desc" },
    });
    const returnUncertain =
      latestReturnJob?.errorCode === "UNKNOWN_OUTCOME" ||
      Boolean(latestReturnJob && readPortalSubmissionIntent(latestReturnJob));

    const eligibility = evaluateTarsCloseEligibility({
      portalEnabled: portalGloballyEnabled(),
      portalConfigured: ctx.provider.configured,
      carInId: row?.carIn?.id ?? null,
      externalRentalDid: base.externalRentalDid,
      manualTarsReference: row?.manualTarsReference ?? null,
      returnRentalStatus: returnStatus,
      createRentalStatus: createStatus,
      returnInFlight,
      returnUncertain,
    });
    if (!eligibility.eligible) {
      // Same Idempotency-Key must replay the original close, even after the
      // first submit made the agreement ineligible (CLOSE_IN_PROGRESS).
      const replay = await prisma.idempotencyKey.findUnique({
        where: {
          scope_key: {
            scope: `${TARS_IDEMPOTENCY_SCOPE}:${contractId}:RETURN_RENTAL`,
            key: idempotencyKey,
          },
        },
        select: { id: true },
      });
      if (!replay) throw tarsError.closeNotEligible(eligibility.reasons);
    }

    return integration.execute(contractId, "RETURN_RENTAL", {
      idempotencyKey,
      staffInitiatedClose: true,
    });
  }

  async function executeOperation(
    contractId: string,
    operationType: TarsOperationTypeKey,
    options: {
      idempotencyKey?: string;
      correlationSubject?: string;
    } = {},
  ): Promise<TarsExecutionResult> {
    const ctx = await assertProviderReady(contractId);
    if (ctx.provider.companyCode !== ctx.company.companyCode) {
      throw tarsError.providerCompanyMismatch();
    }
    return integration.execute(contractId, operationType, options);
  }

  /**
   * Single-job CREATE_RENTAL trigger, called fire-and-forget from the Car-Out
   * completion path (where activatedAt is set and contract.activated fires).
   * NEVER throws and NEVER blocks Car-Out: duplicates are benign, unexpected
   * failures log loudly and alert TARS_OPERATE users.
   */
  async function enqueueCreateRentalAfterCarOut(contractId: string): Promise<void> {
    try {
      const ctx = await resolveTarsContractContext(prisma, contractId);
      // Not an active portal company: nothing to do, quietly.
      if (!ctx.provider.configured || ctx.provider.name !== "portal") return;

      const result = await integration.execute(contractId, "CREATE_RENTAL");

      if (result.status === "FAILED") {
        fastify.log.error(
          { contractId, errorCode: result.errorCode },
          "tars: CREATE_RENTAL enqueue after Car-Out failed",
        );
        await notifyTarsCreateRentalAttention(prisma, fastify.notify, {
          companyId: ctx.company.companyId,
          contractId,
          reason: "ENQUEUE_FAILED",
          errorCode: result.errorCode,
        }).catch(() => undefined);
        return;
      }

      if (result.providerRequestId) {
        const job = await prisma.tarsPortalJob.findUnique({
          where: { id: result.providerRequestId },
          select: { payload: true, contractNumber: true },
        });
        const payload = readCreateRentalJobPayload(job?.payload);
        if (payload && payload.missing.length > 0) {
          fastify.log.warn(
            { contractId, jobId: result.providerRequestId, missing: payload.missing },
            "tars: CREATE_RENTAL parked for missing input",
          );
          await notifyTarsCreateRentalAttention(prisma, fastify.notify, {
            companyId: ctx.company.companyId,
            contractId,
            contractNumber: job?.contractNumber ?? payload.contract.contractNumber,
            jobId: result.providerRequestId,
            reason: "MISSING_INPUT",
            missing: payload.missing,
          }).catch(() => undefined);
        }
      }
    } catch (err) {
      const reason = err instanceof AppError ? String(err.context?.reason ?? "") : "";
      if (
        reason === TARS_ERROR_REASONS.OPERATION_IN_PROGRESS ||
        reason === TARS_ERROR_REASONS.OPERATION_ALREADY_COMPLETED ||
        reason === TARS_ERROR_REASONS.NOT_CONFIGURED
      ) {
        return; // benign: a duplicate Car-Out signal or a non-portal company
      }
      fastify.log.error({ err, contractId }, "tars: CREATE_RENTAL enqueue after Car-Out threw");
      try {
        const ctx = await resolveTarsContractContext(prisma, contractId);
        await notifyTarsCreateRentalAttention(prisma, fastify.notify, {
          companyId: ctx.company.companyId,
          contractId,
          reason: "ENQUEUE_FAILED",
          errorCode: err instanceof AppError ? String(err.code) : "PROVIDER_ERROR",
        });
      } catch {
        /* alerting must never throw either */
      }
    }
  }

  async function refreshPendingOperation(operationId: string) {
    const operation = await prisma.tarsOperation.findUnique({
      where: { id: operationId },
      select: { contractId: true },
    });
    if (!operation) throw tarsError.contractNotFound();
    await resolveTarsContractContext(prisma, operation.contractId);
    return integration.refreshPendingOperation(operationId);
  }

  async function getOtpPublicState(contractId: string): Promise<TarsOtpPublicState> {
    await resolveTarsContractContext(prisma, contractId);
    return otp.getPublicState(contractId);
  }

  async function requestOtp(contractId: string) {
    const ctx = await resolveTarsContractContext(prisma, contractId);
    if (!ctx.provider.configured) throw tarsError.notConfigured();
    return otp.requestOtp(contractId);
  }

  async function verifyOtp(contractId: string, code: string) {
    const ctx = await resolveTarsContractContext(prisma, contractId);
    if (!ctx.provider.configured) throw tarsError.notConfigured();
    return otp.verifyOtp(contractId, code);
  }

  async function isOtpVerificationSatisfied(contractId: string) {
    await resolveTarsContractContext(prisma, contractId);
    return otp.isVerificationSatisfied(contractId);
  }

  return {
    resolveTarsContractContext: (contractId: string) =>
      resolveTarsContractContext(prisma, contractId),
    getIntegrationState,
    executeOperation,
    closeTarsAgreement,
    enqueueCreateRentalAfterCarOut,
    refreshPendingOperation,
    getOtpPublicState,
    requestOtp,
    verifyOtp,
    isOtpVerificationSatisfied,
    buildOperationInput: integration.buildOperationInput,
  };
}

export type TarsWorkflowOrchestrator = ReturnType<typeof createTarsWorkflowOrchestrator>;
