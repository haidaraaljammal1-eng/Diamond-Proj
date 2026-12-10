import type { TarsPortalJob } from "@prisma/client";
import type { PortalFlowContext } from "src/tars-worker/flows/flow-context";
import { runEgressCheckFlow } from "src/tars-worker/flows/egress-check.flow";
import { runLoginFlow } from "src/tars-worker/flows/login.flow";

export type PortalFlowOutcome = {
  result: Record<string, unknown>;
  evidenceKey?: string;
  errorCode?: string;
};

export type PortalFlowRunner = (job: TarsPortalJob, ctx: PortalFlowContext) => Promise<PortalFlowOutcome>;

const registry: Partial<Record<TarsPortalJob["kind"], PortalFlowRunner>> = {
  EGRESS_CHECK: (job) => runEgressCheckFlow(job),
  LOGIN: runLoginFlow,
};

export function runFlowForJob(job: TarsPortalJob, ctx: PortalFlowContext): Promise<PortalFlowOutcome> {
  const flow = registry[job.kind];
  if (!flow) {
    return Promise.resolve({ result: { stub: true, kind: job.kind }, errorCode: "SELECTOR_NOT_CONFIGURED" });
  }
  return flow(job, ctx);
}