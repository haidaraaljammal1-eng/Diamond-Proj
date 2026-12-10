import type { TarsPortalJob } from "@prisma/client";
import type { PortalFlowContext } from "src/tars-worker/flows/flow-context";
import { runEgressCheckFlow } from "src/tars-worker/flows/egress-check.flow";
import { runLoginFlow } from "src/tars-worker/flows/login.flow";
import { runSalikTripsFlow } from "src/tars-worker/flows/salik-trips.flow";
import { runTarsFinesFlow } from "src/tars-worker/flows/tars-fines.flow";

export type PortalFlowOutcome = {
  result: Record<string, unknown>;
  evidenceKey?: string;
  errorCode?: string;
};

export type PortalFlowRunner = (job: TarsPortalJob, ctx: PortalFlowContext) => Promise<PortalFlowOutcome>;

const registry: Partial<Record<TarsPortalJob["kind"], PortalFlowRunner>> = {
  EGRESS_CHECK: (job) => runEgressCheckFlow(job),
  LOGIN: runLoginFlow,
  PULL_SALIK: runSalikTripsFlow,
  PULL_FINES: runTarsFinesFlow,
};

export function runFlowForJob(job: TarsPortalJob, ctx: PortalFlowContext): Promise<PortalFlowOutcome> {
  const flow = registry[job.kind];
  if (!flow) {
    return Promise.resolve({ result: { stub: true, kind: job.kind }, errorCode: "SELECTOR_NOT_CONFIGURED" });
  }
  return flow(job, ctx);
}