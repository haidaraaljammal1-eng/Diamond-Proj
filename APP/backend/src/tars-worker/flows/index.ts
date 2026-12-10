import type { TarsPortalJob } from "@prisma/client";
import { runEgressCheckFlow } from "src/tars-worker/flows/egress-check.flow";

export type PortalFlowRunner = (job: TarsPortalJob) => Promise<{
  result: Record<string, unknown>;
  evidenceKey?: string;
  errorCode?: string;
}>;

const registry: Partial<Record<TarsPortalJob["kind"], PortalFlowRunner>> = {
  EGRESS_CHECK: runEgressCheckFlow,
};

/** P4 stubs — LOGIN/CREATE/etc. land in P5–P7. */
export function runFlowForJob(job: TarsPortalJob): Promise<{
  result: Record<string, unknown>;
  evidenceKey?: string;
  errorCode?: string;
}> {
  const flow = registry[job.kind];
  if (!flow) {
    return Promise.resolve({ result: { stub: true, kind: job.kind }, errorCode: "SELECTOR_NOT_CONFIGURED" });
  }
  return flow(job);
}