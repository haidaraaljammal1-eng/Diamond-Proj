import type { TarsPortalJob } from "@prisma/client";
import type { PortalFlowContext } from "src/tars-worker/flows/flow-context";
import { runEgressCheckFlow } from "src/tars-worker/flows/egress-check.flow";
import { runLoginFlow } from "src/tars-worker/flows/login.flow";
import { runSalikTripsFlow } from "src/tars-worker/flows/salik-trips.flow";
import { runTarsFinesFlow } from "src/tars-worker/flows/tars-fines.flow";
import { runCreateRentalFlow } from "src/tars-worker/flows/create-rental.flow";
import { runUpdateRentalFlow } from "src/tars-worker/flows/update-rental.flow";
import { runReturnRentalFlow } from "src/tars-worker/flows/return-rental.flow";
import { runSettleRentalFlow } from "src/tars-worker/flows/settle-rental.flow";
import { runCancelRentalFlow } from "src/tars-worker/flows/cancel-rental.flow";
import { runLookupAgreementFlow } from "src/tars-worker/flows/lookup-agreement.flow";

export type PortalFlowOutcome = {
  result: Record<string, unknown>;
  evidenceKey?: string;
  errorCode?: string;
  pauseInput?: { stage: string; externalRentalDid?: string | null };
};

export type PortalFlowRunner = (job: TarsPortalJob, ctx: PortalFlowContext) => Promise<PortalFlowOutcome>;

const registry: Partial<Record<TarsPortalJob["kind"], PortalFlowRunner>> = {
  EGRESS_CHECK: (job, ctx) => runEgressCheckFlow(job, ctx),
  LOGIN: runLoginFlow,
  PULL_SALIK: runSalikTripsFlow,
  PULL_FINES: runTarsFinesFlow,
  CREATE_RENTAL: runCreateRentalFlow,
  UPDATE_RENTAL: runUpdateRentalFlow,
  RETURN_RENTAL: runReturnRentalFlow,
  SETTLE_RENTAL: runSettleRentalFlow,
  CANCEL_RENTAL: runCancelRentalFlow,
  LOOKUP_AGREEMENT: runLookupAgreementFlow,
};

export function hasLookupAgreementFlow(): boolean {
  return typeof registry.LOOKUP_AGREEMENT === "function";
}

export function runFlowForJob(job: TarsPortalJob, ctx: PortalFlowContext): Promise<PortalFlowOutcome> {
  const flow = registry[job.kind];
  if (!flow) {
    return Promise.resolve({ result: { stub: true, kind: job.kind }, errorCode: "SELECTOR_NOT_CONFIGURED" });
  }
  return flow(job, ctx);
}