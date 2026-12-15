import type { TarsPortalJob } from "@prisma/client";
import type { PortalFlowContext } from "./flow-context";
import {
  lookupAgreement,
  readGrantFromPayload,
  realReadPermitted,
} from "src/modules/integrations/tars/uae-policy";

type HarnessMatch = {
  company: number;
  agreement: string;
  did: string;
  receipt: string;
  active: boolean;
};

export async function runLookupAgreementFlow(job: TarsPortalJob, ctx: PortalFlowContext) {
  const payload = job.payload as {
    agreement?: string;
    harnessMatches?: HarnessMatch[];
  };
  const agreement = payload.agreement?.trim();
  if (!agreement) return { result: {}, errorCode: "AGREEMENT_REQUIRED" };
  const grant = readGrantFromPayload(job.payload);
  const deviceId = ctx.boundDeviceId ?? "";
  if (!grant || !realReadPermitted(job.companyId, deviceId, job.kind, grant)) {
    return { result: {}, errorCode: "REAL_MUTATION_NOT_AUTHORIZED" };
  }

  const read = async (number: string) => {
    if (process.env.TARS_ACCEPTANCE_HARNESS === "true" && payload.harnessMatches) {
      return payload.harnessMatches.filter((row) => row.agreement === number);
    }
    return [];
  };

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