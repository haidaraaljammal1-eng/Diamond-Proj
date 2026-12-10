import type { TarsOfficialOperationKey } from "../types/tars.types";

export const TARS_OFFICIAL_API_TYPE: Record<TarsOfficialOperationKey, string> = {
  createRental: "CREATE_RENTAL",
  updateRental: "UPDATE_RENTAL",
  returnRental: "RETURN_RENTAL",
  settleRental: "SETTLE_RENTAL",
};

export function isRetryablePortalDetail(status: string): boolean {
  return status === "FAILED" || status === "WAITING_OTP" || status === "WAITING_INPUT";
}