import type { TarsPortalJob } from "@prisma/client";
import { createWorkerRunner } from "./runner";
import { shutdownBrowserContexts } from "./browser/context-manager";
import { hasLookupAgreementFlow } from "src/tars-worker/flows";
import {
  didFromPortalHref,
  readGrantFromPayload,
  realReadPermitted,
} from "src/modules/integrations/tars/uae-policy";

const READ_KINDS = new Set(["LOGIN", "EGRESS_CHECK", "LOOKUP_AGREEMENT"]);

export { pollSalik } from "./salik/tick";
export { shutdownSalik } from "./salik/browser";
export { createWorkerRunner, shutdownBrowserContexts };

export function lookupBound(): boolean {
  return hasLookupAgreementFlow() && didFromPortalHref("/apps/business/en/rentals/B2C:x") === "x";
}

export function officeAllows(
  job: Pick<TarsPortalJob, "companyId" | "kind" | "dedupeKey" | "payload">,
  binding: { device: string; company: number },
): "read" | "deny" {
  if (binding.company !== job.companyId) return "deny";
  if (job.dedupeKey.startsWith("uae-demo:")) return "deny";
  if (!job.dedupeKey.startsWith("uae-accept:")) return "deny";
  if (!READ_KINDS.has(job.kind)) return "deny";
  const grant = readGrantFromPayload(job.payload);
  if (!grant || !realReadPermitted(job.companyId, binding.device, job.kind, grant)) return "deny";
  return "read";
}