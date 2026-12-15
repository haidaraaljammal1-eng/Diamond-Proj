import { reconcileAgreement } from "src/modules/integrations/tars/uae-policy";
import type { AgreementLookupFlowResult, PortalAgreementLookupInput } from "./lookup-agreement.lookup-types";

export type { AgreementLookupFlowResult };

type HarnessPayload = {
  harnessMatches?: Array<{
    company: number;
    agreement: string;
    did: string;
    receipt: string;
    active: boolean;
  }>;
};

/** Integration/lab worker bundle only. Office acceptance build aliases lookup-agreement.read.office. */
export async function portalAgreementLookup(
  input: PortalAgreementLookupInput,
): Promise<AgreementLookupFlowResult> {
  const payload = input.payload as HarnessPayload;
  if (process.env.TARS_ACCEPTANCE_HARNESS === "true" && payload.harnessMatches) {
    const rows = payload.harnessMatches.filter((row) => row.agreement === input.agreement);
    return reconcileAgreement(input.job.companyId, input.agreement, rows);
  }
  return { status: "UNKNOWN_OUTCOME" };
}

/** @deprecated Use portalAgreementLookup */
export async function readAgreementMatches(
  payload: HarnessPayload,
  number: string,
): Promise<NonNullable<HarnessPayload["harnessMatches"]>> {
  if (process.env.TARS_ACCEPTANCE_HARNESS === "true" && payload.harnessMatches) {
    return payload.harnessMatches.filter((row) => row.agreement === number);
  }
  return [];
}