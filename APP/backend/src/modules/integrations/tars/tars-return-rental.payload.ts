import type { Prisma } from "@prisma/client";
import type { TarsReturnRentalInput } from "src/modules/integrations/tars/tars.types";

/** Worker job payload: Car-In fields the RETURN flow reads via flowQuery. */
export function buildReturnRentalJobPayload(
  input: TarsReturnRentalInput,
  extra: {
    damageIn?: unknown;
    vehicleUndamaged?: boolean;
  } = {},
): Prisma.InputJsonValue {
  const doc = input.returnDocumentation;
  const damageIn = extra.damageIn;
  const hasDamage =
    Array.isArray(damageIn) && damageIn.length > 0
      ? true
      : extra.vehicleUndamaged === false
        ? true
        : false;
  const vehicleUndamaged = extra.vehicleUndamaged ?? !hasDamage;

  return {
    companyId: input.company.companyId,
    contractId: input.contract.contractId,
    externalRentalDid: input.externalRentalDid,
    occurredAt: doc.occurredAt.toISOString(),
    checkInAt: doc.occurredAt.toISOString(),
    mileageIn: doc.odometer,
    odometer: doc.odometer,
    fuelIn: doc.fuelLevel,
    fuelLevel: doc.fuelLevel,
    returnNotes: doc.notes,
    damageIn: damageIn as Prisma.InputJsonValue | undefined,
    vehicleDamaged: !vehicleUndamaged,
    vehicleUndamaged,
  };
}