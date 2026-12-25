import type { TarsPortalJob } from "@prisma/client";
import type { PortalFlowContext } from "./flow-context";
import type { LiveGrant } from "src/modules/integrations/tars/uae-policy";

export type AgreementLookupFlowResult =
  | { status: "CONFIRMED"; did: string; receipt: string }
  | { status: "UNKNOWN_OUTCOME" }
  | { status: "NO_MATCH" }
  | { status: "AMBIGUOUS_MATCH"; count: number }
  | { status: "UNRESOLVED_EVIDENCE"; missing: string[]; note?: string }
  | { status: "COMPANY_UNVERIFIED" }
  | { status: "AUTH_FAILED"; errorCode: string }
  | { status: "DESTINATION_MISMATCH" }
  | { status: "ALREADY_CLOSED"; did: string; receipt: string };

export type PortalAgreementLookupInput = {
  job: TarsPortalJob;
  ctx: PortalFlowContext;
  agreement: string;
  grant: LiveGrant;
  payload: { portalBaseUrl?: string };
};