import type { PrismaClient } from "@prisma/client";
import { portalGloballyEnabled } from "src/modules/integrations/tars-portal/portal-active.cache";

export type VehicleOpenTarsAgreementWarning = {
  contractId: string;
  contractNumber: string;
  externalRentalDid: string | null;
  manualTarsReference: string | null;
};

function registrationConfirmed(row: {
  manualTarsReference: string | null;
  tarsIntegration: { externalRentalDid: string | null } | null;
  tarsOperations: { operationType: string; status: string }[];
}): boolean {
  const did = row.tarsIntegration?.externalRentalDid?.trim() ?? "";
  if (!did) return false;
  const createOk = row.tarsOperations.some(
    (op) => op.operationType === "CREATE_RENTAL" && op.status === "SUCCEEDED",
  );
  const manualOk = Boolean(row.manualTarsReference?.trim());
  return createOk || manualOk;
}

function externalReturnOpen(row: {
  tarsOperations: { operationType: string; status: string }[];
}): boolean {
  return !row.tarsOperations.some(
    (op) => op.operationType === "RETURN_RENTAL" && op.status === "SUCCEEDED",
  );
}

/** Warn before a new rental when the vehicle still has an open external TARS agreement. */
export async function findVehicleOpenTarsAgreement(
  prisma: PrismaClient,
  input: {
    companyId: number;
    vehicleId: number;
    excludeContractId?: string;
  },
): Promise<VehicleOpenTarsAgreementWarning | null> {
  if (!portalGloballyEnabled()) return null;

  const candidates = await prisma.contract.findMany({
    where: {
      companyId: input.companyId,
      vehicleId: input.vehicleId,
      ...(input.excludeContractId ? { id: { not: input.excludeContractId } } : {}),
      tarsIntegration: { externalRentalDid: { not: null } },
    },
    select: {
      id: true,
      contractNumber: true,
      manualTarsReference: true,
      tarsIntegration: { select: { externalRentalDid: true } },
      tarsOperations: {
        where: { operationType: { in: ["CREATE_RENTAL", "RETURN_RENTAL"] } },
        select: { operationType: true, status: true },
      },
    },
    orderBy: { updatedAt: "desc" },
    take: 8,
  });

  for (const row of candidates) {
    if (!registrationConfirmed(row) || !externalReturnOpen(row)) continue;
    return {
      contractId: row.id,
      contractNumber: row.contractNumber,
      externalRentalDid: row.tarsIntegration?.externalRentalDid ?? null,
      manualTarsReference: row.manualTarsReference,
    };
  }
  return null;
}