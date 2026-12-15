import type { TarsPortalJob } from "@prisma/client";
import { createWorkerRunner } from "./runner";
import { shutdownBrowserContexts } from "./browser/context-manager";
import {
  didFromPortalHref,
  lookupAgreement,
  realReadPermitted,
} from "src/modules/integrations/tars/uae-policy";

const READ_KINDS = new Set(["LOGIN", "EGRESS_CHECK"]);

export { createWorkerRunner, shutdownBrowserContexts };

/** Office package: read jobs need a server grant. Every other kind is refused before a browser action. */
export function lookupBound(): boolean {
  return typeof lookupAgreement === "function" && didFromPortalHref("/apps/business/en/rentals/B2C:x") === "x";
}

export function officeAllows(job: Pick<TarsPortalJob, "kind" | "dedupeKey" | "payload">): "read" | "deny" {
  if (job.dedupeKey.startsWith("uae-demo:")) return "deny";
  if (!READ_KINDS.has(job.kind)) return "deny";
  if (!realReadPermitted(job.payload, job.kind)) return "deny";
  return "read";
}