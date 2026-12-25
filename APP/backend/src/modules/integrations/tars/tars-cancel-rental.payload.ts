import type { Prisma } from "@prisma/client";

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
  };
}