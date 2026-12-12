import type { FastifyInstance } from "fastify";
import type { TarsOperationType } from "@prisma/client";
import { AppError } from "src/lib/errors/app-error";
import {
  portalGloballyEnabled,
  refreshPortalActiveCache,
} from "src/modules/integrations/tars-portal/portal-active.cache";
import { createTarsWorkflowOrchestrator } from "src/modules/integrations/tars/tars-workflow.orchestrator";
import { isOperationInFlight } from "src/modules/integrations/tars/tars.projection";
import { TARS_ERROR_REASONS } from "src/modules/integrations/tars/tars.errors";
import { enqueuePortalEgressChecks } from "src/modules/integrations/tars-portal/portal-egress.scheduler";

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

  interface TarsCycleStats {
    activeCompanies: number;
    refreshed: number;
    updateStarted: number;
    returnStarted: number;
    settleStarted: number;
  }

  let cycleInFlight: Promise<TarsCycleStats> | null = null;

  async function runTarsCycleInner(): Promise<TarsCycleStats> {
    if (!portalGloballyEnabled()) {
      return {
        activeCompanies: 0,
        refreshed: 0,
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

    const refreshed = await refreshPendingForActiveCompanies(activeCodes);

    // CREATE_RENTAL is intentionally absent here: exactly one typed job is
    // enqueued from the Car-Out completion path (see orchestrator
    // enqueueCreateRentalAfterCarOut). Nothing TARS-related triggers at
    // sign/pay/rental-link time.
    const [updateStarted, returnStarted, settleStarted] = await Promise.all([
      runUpdateCandidates(activeCodes),
      runReturnCandidates(activeCodes),
      runSettleCandidates(activeCodes),
    ]);

    return {
      activeCompanies: activeCodes.length,
      refreshed,
      updateStarted,
      returnStarted,
      settleStarted,
    };
  }

  async function runTarsCycle(): Promise<TarsCycleStats> {
    if (cycleInFlight) return cycleInFlight;
    cycleInFlight = runTarsCycleInner().finally(() => {
      cycleInFlight = null;
    });
    return cycleInFlight;
  }

  return { runTarsCycle };
}