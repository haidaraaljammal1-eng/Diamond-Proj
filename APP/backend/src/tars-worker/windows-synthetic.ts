import type { TarsPortalJob } from "@prisma/client";

export function bindDemoPortal(job: TarsPortalJob) {
  job.payload = { ...(job.payload as object), portalBaseUrl: "http://127.0.0.1:18787" };
}

export { shutdownBrowserContexts } from "./browser/context-manager";
export { createWorkerRunner } from "./runner";
export { readPortalSubmissionIntent } from "src/modules/integrations/tars-portal/portal-external-mutation";
