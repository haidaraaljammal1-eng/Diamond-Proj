import { isOperationInFlight } from "src/modules/integrations/tars/tars.projection";
import type { TarsProjectionStatus } from "src/modules/integrations/tars/tars.constants";

export type TarsExternalAgreementStatus = "UNKNOWN" | "OPEN" | "CLOSED";

export type TarsCloseIneligibilityReason =
  | "PORTAL_DISABLED"
  | "NOT_CONFIGURED"
  | "CAR_IN_REQUIRED"
  | "CREATE_NOT_SUCCEEDED"
  | "MANUAL_REFERENCE_WITHOUT_DID"
  | "EXTERNAL_DID_MISSING"
  | "ALREADY_CLOSED"
  | "CLOSE_IN_PROGRESS"
  | "UNCERTAIN_OUTCOME";

export type TarsCloseEligibility = {
  eligible: boolean;
  reasons: TarsCloseIneligibilityReason[];
  externalAgreementStatus: TarsExternalAgreementStatus;
};

function agreementStatusFromReturn(
  returnStatus: TarsProjectionStatus | undefined,
): TarsExternalAgreementStatus {
  if (returnStatus === "SUCCEEDED") return "CLOSED";
  if (
    returnStatus === "SUBMITTING" ||
    returnStatus === "PENDING_PROVIDER" ||
    returnStatus === "PROCESSING" ||
    returnStatus === "PENDING"
  ) {
    return "OPEN";
  }
  return "UNKNOWN";
}

export function evaluateTarsCloseEligibility(input: {
  portalEnabled: boolean;
  portalConfigured: boolean;
  carInId: string | null;
  externalRentalDid: string | null;
  manualTarsReference: string | null;
  returnRentalStatus: TarsProjectionStatus | undefined;
  createRentalStatus: TarsProjectionStatus | undefined;
  returnInFlight: boolean;
  returnUncertain: boolean;
}): TarsCloseEligibility {
  const reasons: TarsCloseIneligibilityReason[] = [];
  const externalAgreementStatus = agreementStatusFromReturn(input.returnRentalStatus);
  const did = input.externalRentalDid?.trim() ?? "";
  const manualRef = input.manualTarsReference?.trim() ?? "";
  const registrationConfirmed =
    input.createRentalStatus === "SUCCEEDED" || (Boolean(manualRef) && Boolean(did));

  if (!input.portalEnabled) reasons.push("PORTAL_DISABLED");
  if (!input.portalConfigured) reasons.push("NOT_CONFIGURED");
  if (!input.carInId) reasons.push("CAR_IN_REQUIRED");
  if (!did) {
    if (manualRef) reasons.push("MANUAL_REFERENCE_WITHOUT_DID");
    else reasons.push("EXTERNAL_DID_MISSING");
  } else if (!registrationConfirmed) {
    reasons.push("CREATE_NOT_SUCCEEDED");
  }
  if (input.returnRentalStatus === "SUCCEEDED") reasons.push("ALREADY_CLOSED");
  if (input.returnInFlight) reasons.push("CLOSE_IN_PROGRESS");
  if (input.returnUncertain) reasons.push("UNCERTAIN_OUTCOME");

  return {
    eligible: reasons.length === 0,
    reasons,
    externalAgreementStatus,
  };
}

export function isReturnOperationInFlight(status: string): boolean {
  return isOperationInFlight(status);
}