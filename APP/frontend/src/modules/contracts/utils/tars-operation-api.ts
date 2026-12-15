import type { TarsOfficialOperationKey } from "../types/tars.types";

export const TARS_OFFICIAL_API_TYPE: Record<TarsOfficialOperationKey, string> = {
  createRental: "CREATE_RENTAL",
  updateRental: "UPDATE_RENTAL",
  returnRental: "RETURN_RENTAL",
  settleRental: "SETTLE_RENTAL",
};

export function isRetryablePortalDetail(status: string): boolean {
  return status === "WAITING_INPUT";
}
export function portalLabel(detail?: import("../types/tars.types").TarsOperationDetailDto) {
  if (!detail) return null;
  if (detail.lastErrorCode === "UNKNOWN_OUTCOME") return "reconcile";
  if (detail.workerSilent) return "offline";
  switch (detail.status) {
    case "WAITING_OTP":
      return "otp";
    case "WAITING_INPUT":
      return "input";
    case "RUNNING":
      return "working";
    case "QUEUED":
      return "queued";
    case "FAILED":
      return "failed";
    case "SUCCEEDED":
      return "confirmed";
    default:
      return null;
  }
}
