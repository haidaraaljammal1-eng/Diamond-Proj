import type { TarsPortalJob } from "@prisma/client";
import type { PortalFlowContext } from "./flow-context";
import {
  lookupAgreement,
  readGrantFromPayload,
  realReadPermitted,
} from "src/modules/integrations/tars/uae-policy";
import { readAgreementMatches } from "src/tars-worker/flows/lookup-agreement.read";

export async function runLookupAgreementFlow(job: TarsPortalJob, ctx: PortalFlowContext) {
  const payload = job.payload as { agreement?: string; harnessMatches?: unknown };
  const agreement = payload.agreement?.trim();
  if (!agreement) return { result: {}, errorCode: "AGREEMENT_REQUIRED" };
  const grant = readGrantFromPayload(job.payload);
  const deviceId = ctx.boundDeviceId ?? "";
  if (!grant || !realReadPermitted(job.companyId, deviceId, job.kind, grant)) {
    return { result: {}, errorCode: "REAL_MUTATION_NOT_AUTHORIZED" };
  }

  const read = (number: string) =>
    readAgreementMatches(payload as Parameters<typeof readAgreementMatches>[0], number);

  try {
    const outcome = await lookupAgreement(
      "LIVE_READ_ONLY",
      {
        company: job.companyId,
        portal: job.portal,
        device: grant.device,
        origin: grant.origin,
      },
      agreement,
      grant,
      read,
    );
    return { result: outcome };
  } catch {
    return { result: { status: "UNKNOWN_OUTCOME" }, errorCode: "LOOKUP_NOT_AUTHORIZED" };
  }
}