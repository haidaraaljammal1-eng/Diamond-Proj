import type { Prisma } from "@prisma/client";

export const TARS_CANCEL_REQUIRES_MANUAL = "TARS_CANCEL_REQUIRES_MANUAL";
export const TARS_CANCEL_NOT_STAFF_AUTHORIZED = "TARS_CANCEL_NOT_STAFF_AUTHORIZED";

export function buildCancelRentalJobPayload(input: {
  companyId: number;
  contractId: string;
  contractNumber: string;
  externalRentalDid: string | null;
  reason: "PENDING_RENTAL_DELETE";
}): Prisma.InputJsonValue {
  return {
    companyId: input.companyId,
    contractId: input.contractId,
    contractNumber: input.contractNumber,
    externalRentalDid: input.externalRentalDid,
    sourceContractId: input.contractId,
    cancelReason: input.reason,
    staffAuthorizedCancel: false,
    localDeleteDoesNotAuthorizeCancel: true,
  };
}

/** Local Diamond deletion never authorizes a live TARS cancel. */
export function isStaffAuthorizedTarsCancel(payload: unknown): boolean {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const row = payload as {
    staffAuthorizedCancel?: unknown;
    localDeleteDoesNotAuthorizeCancel?: unknown;
  };
  if (row.localDeleteDoesNotAuthorizeCancel === true) return false;
  return row.staffAuthorizedCancel === true;
}