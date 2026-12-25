import type { PrismaClient } from "@prisma/client";
import { portalGloballyEnabled } from "src/modules/integrations/tars-portal/portal-active.cache";

export type VehicleOpenTarsAgreementWarning = {
  contractId: string;
  contractNumber: string;
  externalRentalDid: string | null;
};

/** Warn before a new rental when the vehicle still has an open external TARS agreement. */
export async function findVehicleOpenTarsAgreement(
  prisma: PrismaClient,
  vehicleId: number,
): Promise<VehicleOpenTarsAgreementWarning | null> {
  if (!portalGloballyEnabled()) return null;

  const candidates = await prisma.contract.findMany({
    where: {
      vehicleId,
      carIn: { isNot: null },
      tarsIntegration: { externalRentalDid: { not: null } },
    },
    select: {
      id: true,
      contractNumber: true,
      tarsIntegration: { select: { externalRentalDid: true } },
      tarsOperations: {
        where: { operationType: { in: ["CREATE_RENTAL", "RETURN_RENTAL"] } },
        select: { operationType: true, status: true },
      },
    },
    orderBy: { updatedAt: "desc" },
    take: 5,
  });

  for (const row of candidates) {
    const createOk = row.tarsOperations.some(
      (op) => op.operationType === "CREATE_RENTAL" && op.status === "SUCCEEDED",
    );
    const returnClosed = row.tarsOperations.some(
      (op) => op.operationType === "RETURN_RENTAL" && op.status === "SUCCEEDED",
    );
    if (createOk && !returnClosed) {
      return {
        contractId: row.id,
        contractNumber: row.contractNumber,
        externalRentalDid: row.tarsIntegration?.externalRentalDid ?? null,
      };
    }
  }
  return null;
}