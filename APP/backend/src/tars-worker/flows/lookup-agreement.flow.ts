import type { TarsPortalJob } from "@prisma/client";
import type { PortalFlowContext } from "./flow-context";
import {
  readGrantFromPayload,
  realReadPermitted,
  liveCapability,
} from "src/modules/integrations/tars/uae-policy";
import { portalAgreementLookup } from "src/tars-worker/flows/lookup-agreement.read";

export async function runLookupAgreementFlow(job: TarsPortalJob, ctx: PortalFlowContext) {
  const payload = job.payload as { agreement?: string; portalBaseUrl?: string };
  const agreement = payload.agreement?.trim();
  if (!agreement) return { result: {}, errorCode: "AGREEMENT_REQUIRED" };
  const grant = readGrantFromPayload(job.payload);
  const deviceId = ctx.boundDeviceId ?? "";
  if (!grant || !realReadPermitted(job.companyId, deviceId, job.kind, grant)) {
    return { result: {}, errorCode: "REAL_MUTATION_NOT_AUTHORIZED" };
  }
  if (
    !liveCapability(
      "LIVE_READ_ONLY",
      {
        company: job.companyId,
        portal: job.portal,
        device: grant.device,
        kind: job.kind,
        origin: grant.origin,
      },
      grant,
    )
  ) {
    return { result: { status: "UNKNOWN_OUTCOME" }, errorCode: "LOOKUP_NOT_AUTHORIZED" };
  }

  const outcome = await portalAgreementLookup({ job, ctx, agreement, grant, payload });
  if (outcome.status === "AUTH_FAILED") {
    return { result: { status: "UNKNOWN_OUTCOME" }, errorCode: outcome.errorCode };
  }
  if (outcome.status === "DESTINATION_MISMATCH") {
    return { result: { status: "UNKNOWN_OUTCOME" }, errorCode: "DESTINATION_MISMATCH" };
  }
  return { result: outcome };
}