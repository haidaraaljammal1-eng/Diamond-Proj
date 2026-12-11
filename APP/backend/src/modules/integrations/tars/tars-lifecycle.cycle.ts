import type { FastifyInstance } from "fastify";
import type { TarsOperationType } from "@prisma/client";
import { AppError } from "src/lib/errors/app-error";
import {
  portalGloballyEnabled,
  refreshPortalActiveCache,
} from "src/modules/integrations/tars-portal/portal-active.cache";
import {
  isCreateRentalMappingComplete,
  TARS_CONTRACT_INCLUDE,
} from "src/modules/integrations/tars/tars.mapper";
import { createTarsWorkflowOrchestrator } from "src/modules/integrations/tars/tars-workflow.orchestrator";
import { isOperationInFlight } from "src/modules/integrations/tars/tars.projection";
import { TARS_ERROR_REASONS } from "src/modules/integrations/tars/tars.errors";
import { enqueuePortalEgressChecks } from "src/modules/integrations/tars-portal/portal-egress.scheduler";

const RENTAL_LINK_OUTBOX = "contract.rental_link_issued";
const CREATE_STATUSES = ["AWAITING", "FORM", "SIGNED", "PAID", "ACTIVE"] as const;

function isIgnorableTarsError(err: unknown): boolean {
  if (!(err instanceof AppError)) return false;
  const reason = String(err.context?.reason ?? "");
  return (
    reason === TARS_ERROR_REASONS.OPERATION_IN_PROGRESS ||
    reason === TARS_ERROR_REASONS.OPERATION_ALREADY_COMPLETED ||
    reason === TARS_ERROR_REASONS.NOT_CONFIGURED
  );
}

async function hasSuccessfulOperation(
  prisma: FastifyInstance["prisma"],
  contractId: string,
  operationType: TarsOperationType,
  correlationSubject?: string | null,
): Promise<boolean> {
  const row = await prisma.tarsOperation.findFirst({
    where: {
      contractId,
      operationType,
      status: "SUCCEEDED",
      ...(correlationSubject ? { correlationSubject } : {}),
    },
    select: { id: true },
  });
  return Boolean(row);
}

async function hasInFlightOperation(
  prisma: FastifyInstance["prisma"],
  contractId: string,
  operationType: TarsOperationType,
  correlationSubject?: string | null,
): Promise<boolean> {
  const rows = await prisma.tarsOperation.findMany({
    where: {
      contractId,
      operationType,
      ...(correlationSubject ? { correlationSubject } : {}),
    },
    select: { status: true },
  });
  return rows.some((row) => isOperationInFlight(row.status));
}

export function createTarsLifecycleCycle(app: FastifyInstance) {
  const prisma = app.prisma;
  const orchestrator = createTarsWorkflowOrchestrator(app);

  async function refreshPendingForActiveCompanies(activeCodes: string[]): Promise<number> {
    if (activeCodes.length === 0) return 0;
    const pending = await prisma.tarsOperation.findMany({
      where: {
        status: "PENDING_PROVIDER",
        providerRequestId: { not: null },
        contract: { company: { code: { in: activeCodes } } },
      },
      select: { id: true },
      take: 40,
    });
    let refreshed = 0;
    for (const row of pending) {
      try {
        await orchestrator.refreshPendingOperation(row.id);
        refreshed += 1;
      } catch (err) {
        app.log.warn({ err, operationId: row.id }, "tars-lifecycle: pending refresh failed");
      }
    }
    return refreshed;
  }

  /** When renter data appears, advance the same portal job from OPEN → ATTACH_RENTER. */
  async function promoteOpenCreateToAttach(activeCodes: string[]): Promise<number> {
    if (activeCodes.length === 0) return 0;
    const pending = await prisma.tarsOperation.findMany({
      where: {
        operationType: "CREATE_RENTAL",
        status: "PENDING_PROVIDER",
        providerRequestId: { not: null },
        contract: { company: { code: { in: activeCodes } } },
      },
      select: { contractId: true, providerRequestId: true },
      take: 40,
    });
    let promoted = 0;
    for (const op of pending) {
      const row = await prisma.contract.findUnique({
        where: { id: op.contractId },
        include: TARS_CONTRACT_INCLUDE,
      });
      if (!row || !isCreateRentalMappingComplete(row)) continue;
      const job = await prisma.tarsPortalJob.findUnique({
        where: { id: op.providerRequestId! },
        select: { id: true, stage: true, status: true, payload: true },
      });
      if (!job) continue;
      if (job.stage === "ATTACH_RENTER") continue;
      if (job.stage !== "OPEN" && job.stage !== null) continue;

      const base =
        job.payload && typeof job.payload === "object" && !Array.isArray(job.payload)
          ? (job.payload as Record<string, unknown>)
          : {};
      const nextPayload = {
        ...base,
        companyId: row.company.id,
        contractId: row.id,
        vehicleId: row.vehicle.id,
        customerId: row.customer!.id,
        stage: "ATTACH_RENTER",
      };
      await prisma.tarsPortalJob.update({
        where: { id: job.id },
        data: {
          stage: "ATTACH_RENTER",
          payload: nextPayload,
          ...(job.status === "WAITING_INPUT" ? { status: "QUEUED" } : {}),
        },
      });
      promoted += 1;
    }
    return promoted;
  }

  async function consumeRentalLinkNudges(limit = 30): Promise<Set<string>> {
    const nudged = new Set<string>();
    const now = new Date();
    const rows = await prisma.domainOutboxEvent.findMany({
      where: {
        eventType: RENTAL_LINK_OUTBOX,
        status: "PENDING",
        availableAt: { lte: now },
      },
      orderBy: { id: "asc" },
      take: limit,
    });
    for (const row of rows) {
      const payload = row.payload as Record<string, unknown>;
      const contractId = String(payload.contractId ?? row.aggregateId);
      nudged.add(contractId);
      await prisma.domainOutboxEvent.update({
        where: { id: row.id },
        data: { status: "PROCESSED", processedAt: now },
      });
    }
    return nudged;
  }

  async function listCreateCandidateContractIds(activeCodes: string[]): Promise<string[]> {
    const rows = await prisma.contract.findMany({
      where: {
        status: { in: [...CREATE_STATUSES] },
        company: { code: { in: activeCodes } },
        links: { some: { type: "RENTAL" } },
      },
      select: { id: true },
    });
    const ids: string[] = [];
    for (const row of rows) {
      const deletedIntent = await prisma.domainOutboxEvent.findFirst({
        where: { eventType: "contract.rental_request_deleted", aggregateId: row.id },
        select: { id: true },
      });
      if (deletedIntent) continue;
      ids.push(row.id);
    }
    return ids;
  }

  async function runCreateCandidates(activeCodes: string[]): Promise<number> {
    if (activeCodes.length === 0) return 0;
    const contractIds = await listCreateCandidateContractIds(activeCodes);
    let started = 0;
    for (const contractId of contractIds) {
      if (await hasSuccessfulOperation(prisma, contractId, "CREATE_RENTAL")) continue;
      if (await hasInFlightOperation(prisma, contractId, "CREATE_RENTAL")) continue;

      const row = await prisma.contract.findUnique({
        where: { id: contractId },
        include: TARS_CONTRACT_INCLUDE,
      });
      if (!row) continue;

      try {
        const openOnly = !isCreateRentalMappingComplete(row);
        await orchestrator.executeOperation(contractId, "CREATE_RENTAL", {
          createRentalOpen: openOnly,
        });
        started += 1;
      } catch (err) {
        if (!isIgnorableTarsError(err)) {
          app.log.warn({ err, contractId }, "tars-lifecycle: CREATE failed");
        }
      }
    }
    return started;
  }

  async function runUpdateCandidates(activeCodes: string[]): Promise<number> {
    if (activeCodes.length === 0) return 0;
    const renewals = await prisma.contractRenewal.findMany({
      where: {
        appliedAt: { not: null },
        contract: { company: { code: { in: activeCodes } } },
      },
      select: {
        id: true,
        contractId: true,
        contract: { select: { company: { select: { code: true } } } },
      },
      take: 40,
    });
    let started = 0;
    for (const renewal of renewals) {
      const blocked = await prisma.domainOutboxEvent.findFirst({
        where: {
          eventType: "contract.renewal_not_applied",
          aggregateId: renewal.contractId,
          payload: { path: ["renewalId"], equals: renewal.id },
        },
        select: { id: true },
      });
      if (blocked) continue;
      if (!(await hasSuccessfulOperation(prisma, renewal.contractId, "CREATE_RENTAL"))) continue;
      if (await hasSuccessfulOperation(prisma, renewal.contractId, "UPDATE_RENTAL", renewal.id)) {
        continue;
      }
      if (await hasInFlightOperation(prisma, renewal.contractId, "UPDATE_RENTAL", renewal.id)) {
        continue;
      }
      try {
        await orchestrator.executeOperation(renewal.contractId, "UPDATE_RENTAL", {
          correlationSubject: renewal.id,
        });
        started += 1;
      } catch (err) {
        if (!isIgnorableTarsError(err)) {
          app.log.warn({ err, contractId: renewal.contractId }, "tars-lifecycle: UPDATE failed");
        }
      }
    }
    return started;
  }

  async function runReturnCandidates(activeCodes: string[]): Promise<number> {
    if (activeCodes.length === 0) return 0;
    const rows = await prisma.contract.findMany({
      where: {
        status: { in: ["REVIEW", "CLOSED"] },
        carIn: { isNot: null },
        company: { code: { in: activeCodes } },
      },
      select: { id: true },
      take: 30,
    });
    let started = 0;
    for (const row of rows) {
      if (!(await hasSuccessfulOperation(prisma, row.id, "CREATE_RENTAL"))) continue;
      if (await hasSuccessfulOperation(prisma, row.id, "RETURN_RENTAL")) continue;
      if (await hasInFlightOperation(prisma, row.id, "RETURN_RENTAL")) continue;
      try {
        await orchestrator.executeOperation(row.id, "RETURN_RENTAL");
        started += 1;
      } catch (err) {
        if (!isIgnorableTarsError(err)) {
          app.log.warn({ err, contractId: row.id }, "tars-lifecycle: RETURN failed");
        }
      }
    }
    return started;
  }

  async function runSettleCandidates(activeCodes: string[]): Promise<number> {
    if (activeCodes.length === 0) return 0;
    const rows = await prisma.contract.findMany({
      where: {
        status: "CLOSED",
        reconciliation: { approvedAt: { not: null } },
        company: { code: { in: activeCodes } },
      },
      select: { id: true },
      take: 30,
    });
    let started = 0;
    for (const row of rows) {
      if (!(await hasSuccessfulOperation(prisma, row.id, "RETURN_RENTAL"))) continue;
      if (await hasSuccessfulOperation(prisma, row.id, "SETTLE_RENTAL")) continue;
      if (await hasInFlightOperation(prisma, row.id, "SETTLE_RENTAL")) continue;
      try {
        await orchestrator.executeOperation(row.id, "SETTLE_RENTAL");
        started += 1;
      } catch (err) {
        if (!isIgnorableTarsError(err)) {
          app.log.warn({ err, contractId: row.id }, "tars-lifecycle: SETTLE failed");
        }
      }
    }
    return started;
  }

  let cycleInFlight: Promise<{
    activeCompanies: number;
    refreshed: number;
    attachPromoted: number;
    createStarted: number;
    updateStarted: number;
    returnStarted: number;
    settleStarted: number;
  }> | null = null;

  async function runTarsCycleInner(): Promise<{
    activeCompanies: number;
    refreshed: number;
    attachPromoted: number;
    createStarted: number;
    updateStarted: number;
    returnStarted: number;
    settleStarted: number;
  }> {
    if (!portalGloballyEnabled()) {
      return {
        activeCompanies: 0,
        refreshed: 0,
        attachPromoted: 0,
        createStarted: 0,
        updateStarted: 0,
        returnStarted: 0,
        settleStarted: 0,
      };
    }

    await refreshPortalActiveCache(prisma);
    try {
      await enqueuePortalEgressChecks(prisma);
    } catch {
      /* egress scheduling must not block lifecycle */
    }
    const accounts = await prisma.tarsPortalAccount.findMany({
      where: { enabled: true, portal: "TARS" },
      select: { company: { select: { code: true } } },
    });
    const activeCodes = accounts
      .map((row) => row.company.code)
      .filter((code) => code.trim().length > 0);

    await consumeRentalLinkNudges();
    const refreshed = await refreshPendingForActiveCompanies(activeCodes);
    const attachPromoted = await promoteOpenCreateToAttach(activeCodes);

    const [createStarted, updateStarted, returnStarted, settleStarted] = await Promise.all([
      runCreateCandidates(activeCodes),
      runUpdateCandidates(activeCodes),
      runReturnCandidates(activeCodes),
      runSettleCandidates(activeCodes),
    ]);

    return {
      activeCompanies: activeCodes.length,
      refreshed,
      attachPromoted,
      createStarted,
      updateStarted,
      returnStarted,
      settleStarted,
    };
  }

  async function runTarsCycle(): Promise<{
    activeCompanies: number;
    refreshed: number;
    attachPromoted: number;
    createStarted: number;
    updateStarted: number;
    returnStarted: number;
    settleStarted: number;
  }> {
    if (cycleInFlight) return cycleInFlight;
    cycleInFlight = runTarsCycleInner().finally(() => {
      cycleInFlight = null;
    });
    return cycleInFlight;
  }

  return { runTarsCycle };
}