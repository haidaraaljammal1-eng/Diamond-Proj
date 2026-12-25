import { assignedCompanies } from "../tars-portal/tars-portal-company-access";
import type { Prisma } from "@prisma/client";
import { COMPANY_REF_SELECT } from "src/modules/operating-companies/company-ref";
import { vehicleDisplayName } from "src/modules/vehicles/vehicles.mapper";
import type { TarsOperationTypeKey } from "src/modules/integrations/tars/tars.constants";
import { tarsError } from "src/modules/integrations/tars/tars.errors";
import {
  CREATE_RENTAL_PAYLOAD_SCHEMA,
  createRentalMissingFields,
  deriveRenterCategory,
  fuelLevelToEighths,
  normalizeGender,
  parseRenterCategory,
  type TarsCreateRentalPayload,
} from "src/modules/integrations/tars/tars-create-rental.payload";
import type {
  TarsAttachmentRef,
  TarsCompanyRef,
  TarsContractAcceptanceInput,
  TarsContractRef,
  TarsCompleteContractInput,
  TarsCreateRentalInput,
  TarsCustomerData,
  TarsDrivingLicenseData,
  TarsHandoverInput,
  TarsOperationInput,
  TarsRegisterContractInput,
  TarsRentalData,
  TarsReturnInput,
  TarsCancelRentalInput,
  TarsReturnRentalInput,
  TarsSettleRentalInput,
  TarsUpdateRentalInput,
  TarsUploadRef,
  TarsVehicleData,
} from "src/modules/integrations/tars/tars.types";

/**
 * THE single Diamond → normalized-TARS mapping point. Mapping logic must never
 * be spread across routes or domain services: when official TARS documentation
 * arrives, only this file plus the new adapter change.
 *
 * All values are READ from existing Diamond models. Nothing here accepts
 * caller-supplied vehicle, customer, amount, duration or contract number —
 * those are structurally unavailable to a client because the only input is the
 * persisted Contract aggregate.
 */
const CONTRACT_INCLUDE = {
  vehicle: {
    include: {
      model: { select: { name: true } },
      tarsIntegrations: { select: { companyId: true, externalVehicleDid: true } },
    },
  },
  customer: true,
  acceptance: true,
  carOut: {
    include: {
      performedBy: { select: { id: true, status: true, tarsEmployeeName: true, name: true } },
      photos: {
        orderBy: { sortOrder: "asc" as const },
        include: { attachment: { select: { mimeType: true } } },
      },
    },
  },
  officialReviewDraft: {
    select: {
      plateCode: true,
      damageIn: true,
      additionalDriverName: true,
      additionalDriverNationality: true,
      additionalDriverLicenseNumber: true,
    },
  },
  passportExtractions: {
    where: { document: { supersededAt: null } },
    orderBy: { createdAt: "desc" as const },
    take: 1,
  },
  drivingLicenseExtractions: {
    where: { document: { supersededAt: null } },
    orderBy: { createdAt: "desc" as const },
    take: 1,
  },
  carIn: {
    include: {
      photos: {
        orderBy: { sortOrder: "asc" as const },
        include: { attachment: { select: { mimeType: true } } },
      },
    },
  },
  company: { select: COMPANY_REF_SELECT },
  tarsIntegration: { select: { externalRentalDid: true, externalContractId: true } },
  reconciliation: true,
  licenseVerifications: {
    where: { status: "VALID" as const },
    orderBy: { createdAt: "desc" as const },
    take: 1,
  },
} satisfies Prisma.ContractInclude;

export const TARS_CONTRACT_INCLUDE = CONTRACT_INCLUDE;
export type TarsContractRow = Prisma.ContractGetPayload<{
  include: typeof CONTRACT_INCLUDE;
}>;

/** Calendar date (`YYYY-MM-DD`). License expiry is stored at UTC noon. */
function calendarDate(value: Date | null): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

function contractRef(row: TarsContractRow): TarsContractRef {
  return {
    contractId: row.id,
    contractNumber: row.contractNumber,
    status: row.status,
    termsVersion: row.termsVersion,
  };
}

function companyRef(row: TarsContractRow): TarsCompanyRef {
  return {
    companyId: row.company.id,
    companyCode: row.company.code,
  };
}

function vehicleData(row: TarsContractRow): TarsVehicleData {
  return {
    vehicleId: row.vehicle.id,
    displayName: vehicleDisplayName({
      vehicleName: row.vehicle.vehicleName,
      modelName: row.vehicle.model?.name ?? null,
      modelYear: row.vehicle.modelYear,
      plateNumber: row.vehicle.plateNumber,
    }),
    plateNumber: row.vehicle.plateNumber,
    vin: row.vehicle.vin,
    modelName: row.vehicle.model?.name ?? null,
    modelYear: row.vehicle.modelYear,
    color: row.vehicle.color,
    externalVehicleDid:
      row.vehicle.tarsIntegrations?.find((entry) => entry.companyId === row.company.id)
        ?.externalVehicleDid ?? null,
  };
}

function rentalData(row: TarsContractRow): TarsRentalData {
  return {
    priceType: row.priceType,
    rentalDays: row.rentalDays,
    agreedAmount: row.agreedAmount,
    currency: row.currency,
    depositAmount: row.depositAmount,
    startAt: row.startAt,
    endAt: row.endAt,
  };
}

function customerData(customer: NonNullable<TarsContractRow["customer"]>): TarsCustomerData {
  return {
    customerId: customer.id,
    name: customer.name,
    type: customer.type,
    mobile: customer.mobile,
    email: customer.email,
    nationality: customer.nationality,
    identityNumber: customer.identityNumber,
    passportNumber: customer.passportNumber,
    address: customer.address,
  };
}

/**
 * Verified license only. The latest VALID DrivingLicenseVerification wins; the
 * Customer columns are the fallback because Diamond writes them from that same
 * backend verification, never from customer free text.
 */
function licenseData(row: TarsContractRow): TarsDrivingLicenseData | null {
  const verified = row.licenseVerifications[0];
  if (verified?.licenseNumber) {
    return {
      number: verified.licenseNumber,
      expiryDate: calendarDate(verified.expiryDate),
    };
  }
  if (row.customer?.drivingLicenseNumber) {
    return {
      number: row.customer.drivingLicenseNumber,
      expiryDate: calendarDate(row.customer.drivingLicenseExpiry),
    };
  }
  return null;
}

/** References only — image bytes are never read, copied or encoded here. */
function photoRefs(
  contractId: string,
  side: "car-out" | "car-in",
  photos: Array<{
    attachmentId: string;
    angle: TarsAttachmentRef["angle"];
    id: string;
    attachment: { mimeType: string };
  }>,
): TarsAttachmentRef[] {
  return photos.map((photo) => ({
    attachmentId: photo.attachmentId,
    angle: photo.angle,
    mimeType: photo.attachment.mimeType,
    streamPath: `/contracts/${contractId}/${side}/photos/${photo.id}/stream`,
  }));
}

function assertComplete(operationType: TarsOperationTypeKey, missing: string[]): void {
  if (missing.length > 0) throw tarsError.mappingIncomplete(operationType, missing);
}

function splitPersonName(fullName: string | null | undefined): {
  firstName: string | null;
  lastName: string | null;
} {
  const trimmed = (fullName ?? "").trim().replace(/\s+/g, " ");
  if (!trimmed) return { firstName: null, lastName: null };
  const parts = trimmed.split(" ");
  if (parts.length === 1) return { firstName: parts[0]!, lastName: null };
  return { firstName: parts[0]!, lastName: parts.slice(1).join(" ") };
}

/**
 * THE typed CREATE_RENTAL payload, hydrated server-side at Car-Out completion.
 * Never throws on missing data: the payload enqueues with a precise `missing`
 * list and the worker parks the job on WAITING_INPUT (stage MISSING_INPUT).
 *
 * Source precedence: active (non-superseded) OCR extraction rows first, then
 * the latest VALID license verification, then Customer columns.
 */
export function mapCreateRentalInput(row: TarsContractRow): TarsCreateRentalInput {
  const customer = row.customer;
  const passport = row.passportExtractions[0] ?? null;
  const licenseOcr = row.drivingLicenseExtractions[0] ?? null;
  const verifiedLicense = row.licenseVerifications[0] ?? null;

  const fallbackName = splitPersonName(customer?.name);
  const firstName = passport?.firstName?.trim() || fallbackName.firstName;
  const lastName = passport?.lastName?.trim() || fallbackName.lastName;
  const nationality = customer?.nationality ?? passport?.nationality ?? licenseOcr?.nationality ?? null;
  const emiratesId = customer?.identityNumber ?? null;
  // Stored category wins (derived at public form submit, staff-overridable via
  // the customers API); the derivation stays as the fallback for legacy rows.
  const category =
    parseRenterCategory(customer?.renterCategory) ?? deriveRenterCategory({ emiratesId, nationality });

  const licenseNumber =
    licenseOcr?.licenseNumber ??
    verifiedLicense?.licenseNumber ??
    customer?.drivingLicenseNumber ??
    null;
  const licenseIssueDate = calendarDate(
    licenseOcr?.issueDate ?? customer?.drivingLicenseIssueDate ?? null,
  );
  const licenseExpiryDate = calendarDate(
    licenseOcr?.expiryDate ?? verifiedLicense?.expiryDate ?? customer?.drivingLicenseExpiry ?? null,
  );
  const licensePlaceOfIssue = licenseOcr?.placeOfIssue ?? customer?.drivingLicensePlaceOfIssue ?? null;

  const draft = row.officialReviewDraft;
  const staff = row.carOut?.performedBy;
  const companies = staff ? assignedCompanies(staff.id) : [];
  const additionalDriver =
    draft &&
    (draft.additionalDriverName ||
      draft.additionalDriverNationality ||
      draft.additionalDriverLicenseNumber)
      ? {
          name: draft.additionalDriverName,
          nationality: draft.additionalDriverNationality,
          license: draft.additionalDriverLicenseNumber,
        }
      : undefined;
  const payload: TarsCreateRentalPayload = {
    ...(additionalDriver ? { additionalDriver } : {}),
    ...(row.carOut?.performedBy?.id ? { employeeUserId: row.carOut.performedBy.id } : {}),
    schema: CREATE_RENTAL_PAYLOAD_SCHEMA,
    company: companyRef(row),
    contract: {
      contractId: row.id,
      contractNumber: row.contractNumber,
    },
    customer: {
      firstName,
      lastName,
      gender: normalizeGender(passport?.sex) ?? normalizeGender(customer?.gender),
      dateOfBirth: calendarDate(
        passport?.dateOfBirth ?? licenseOcr?.dateOfBirth ?? customer?.dateOfBirth ?? null,
      ),
      nationality,
      category,
      mobile: customer?.mobile ?? null,
      address: customer?.address ?? null,
      // Structured address parts collected on the renter intake form.
      city: customer?.city ?? null,
      region: customer?.region ?? null,
      country: customer?.country ?? null,
      passportNumber: passport?.passportNumber ?? customer?.passportNumber ?? null,
      passportIssueDate: calendarDate(
        passport?.passportIssueDate ?? customer?.passportIssueDate ?? null,
      ),
      passportExpiryDate: calendarDate(
        passport?.passportExpiryDate ?? customer?.passportExpiryDate ?? null,
      ),
      passportIssuer: passport?.issuingCountry ?? customer?.passportIssuingCountry ?? null,
      emiratesId,
      licenseNumber,
      licenseIssueDate,
      licenseExpiryDate,
      licensePlaceOfIssue,
    },
    vehicle: {
      plateNumber: row.vehicle.plateNumber,
      plateCode: row.officialReviewDraft?.plateCode ?? null,
    },
    agreement: {
      // Agreement start is the real handover time, set by Car-Out completion.
      startAt: row.activatedAt ? row.activatedAt.toISOString() : null,
      endAt: row.endAt ? row.endAt.toISOString() : null,
    },
    fuelOutEighths: fuelLevelToEighths(row.carOut?.fuelOut),
    mileageOut: row.carOut?.mileageOut ?? null,
    contractPdf: {
      contractNumber: row.contractNumber,
    },
    // The handover employee is the source. Missing mappings park the job.
    employeeTarsName:
      staff?.status === "ACTIVE" && companies.length === 1 && companies[0] === row.companyId
        ? (staff?.tarsEmployeeName ?? null)
        : null,
    missing: [],
  };
  payload.missing = createRentalMissingFields(payload);
  return payload;
}

export function mapUpdateRentalInput(
  row: TarsContractRow,
  correlationSubject: string,
  externalRentalDid: string | null,
): TarsUpdateRentalInput {
  assertComplete("UPDATE_RENTAL", correlationSubject ? [] : ["correlationSubject"]);
  return {
    company: companyRef(row),
    contract: contractRef(row),
    rental: rentalData(row),
    correlationSubject,
    externalRentalDid,
  };
}

function uploadRefs(
  photos: Array<{
    attachmentId: string;
    angle: TarsUploadRef["angle"];
    attachment: { mimeType: string };
  }>,
): TarsUploadRef[] {
  return photos.map((photo) => ({
    attachmentId: photo.attachmentId,
    angle: photo.angle,
    mimeType: photo.attachment.mimeType,
    externalUrl: null,
    externalHash: null,
  }));
}

export function mapCancelRentalInput(
  row: TarsContractRow,
  externalRentalDid: string | null,
): TarsCancelRentalInput {
  return {
    company: companyRef(row),
    contract: contractRef(row),
    externalRentalDid,
    reason: "PENDING_RENTAL_DELETE",
  };
}

export function mapReturnRentalInput(
  row: TarsContractRow,
  externalRentalDid: string | null,
): TarsReturnRentalInput {
  assertComplete("RETURN_RENTAL", row.carIn ? [] : ["contract.carIn"]);
  const carIn = row.carIn!;
  const damageIn = row.officialReviewDraft?.damageIn ?? null;
  const hasDamage = Array.isArray(damageIn) && damageIn.length > 0;
  return {
    company: companyRef(row),
    contract: contractRef(row),
    returnDocumentation: {
      occurredAt: carIn.occurredAt,
      odometer: carIn.mileageIn,
      fuelLevel: carIn.fuelIn,
      notes: carIn.notes,
    },
    photos: uploadRefs(carIn.photos),
    externalRentalDid,
    carInDamage: damageIn,
    vehicleUndamaged: !hasDamage,
  };
}

export function mapSettleRentalInput(
  row: TarsContractRow,
  externalRentalDid: string | null,
): TarsSettleRentalInput {
  const reconciliation = row.reconciliation;
  const missing: string[] = [];
  if (!row.carIn) missing.push("contract.carIn");
  if (!reconciliation) missing.push("contract.reconciliation");
  else if (!reconciliation.approvedAt) missing.push("contract.reconciliation.approvedAt");
  assertComplete("SETTLE_RENTAL", missing);

  return {
    company: companyRef(row),
    contract: contractRef(row),
    completion: {
      closedAt: row.closedAt,
      reconciliation: {
        chargesTotal: reconciliation!.chargesTotal,
        depositAmount: reconciliation!.depositAmount,
        deductions: reconciliation!.deductions,
        finalAmount: reconciliation!.finalAmount,
        approvedAt: reconciliation!.approvedAt!,
      },
    },
    externalRentalDid,
  };
}

export function mapRegisterContractInput(row: TarsContractRow): TarsRegisterContractInput {
  const license = licenseData(row);
  const missing: string[] = [];
  if (!row.customer) missing.push("contract.customer");
  if (!license) missing.push("contract.drivingLicense");
  assertComplete("REGISTER_CONTRACT", missing);

  return {
    contract: contractRef(row),
    customer: customerData(row.customer!),
    vehicle: vehicleData(row),
    rental: rentalData(row),
    license: license!,
  };
}

export function mapContractAcceptanceInput(row: TarsContractRow): TarsContractAcceptanceInput {
  assertComplete("CONTRACT_ACCEPTANCE", row.acceptance ? [] : ["contract.acceptance"]);
  const acceptance = row.acceptance!;
  return {
    contract: contractRef(row),
    acceptance: {
      acceptedAt: acceptance.acceptedAt,
      termsVersion: acceptance.termsVersion,
      signatureAttachmentId: acceptance.signatureAttachmentId,
    },
  };
}

export function mapHandoverInput(row: TarsContractRow): TarsHandoverInput {
  assertComplete("HANDOVER", row.carOut ? [] : ["contract.carOut"]);
  const carOut = row.carOut!;
  return {
    contract: contractRef(row),
    handover: {
      occurredAt: carOut.occurredAt,
      odometer: carOut.mileageOut,
      fuelLevel: carOut.fuelOut,
      notes: carOut.notes,
    },
    photos: photoRefs(row.id, "car-out", carOut.photos),
  };
}

export function mapReturnInput(row: TarsContractRow): TarsReturnInput {
  assertComplete("RETURN_DOCUMENTATION", row.carIn ? [] : ["contract.carIn"]);
  const carIn = row.carIn!;
  return {
    contract: contractRef(row),
    returnDocumentation: {
      occurredAt: carIn.occurredAt,
      odometer: carIn.mileageIn,
      fuelLevel: carIn.fuelIn,
      notes: carIn.notes,
    },
    photos: photoRefs(row.id, "car-in", carIn.photos),
  };
}

export function mapCompleteContractInput(row: TarsContractRow): TarsCompleteContractInput {
  const reconciliation = row.reconciliation;
  const missing: string[] = [];
  if (!row.carIn) missing.push("contract.carIn");
  if (!reconciliation) missing.push("contract.reconciliation");
  else if (!reconciliation.approvedAt) missing.push("contract.reconciliation.approvedAt");
  assertComplete("COMPLETE_CONTRACT", missing);

  return {
    contract: contractRef(row),
    completion: {
      closedAt: row.closedAt,
      reconciliation: {
        chargesTotal: reconciliation!.chargesTotal,
        depositAmount: reconciliation!.depositAmount,
        deductions: reconciliation!.deductions,
        finalAmount: reconciliation!.finalAmount,
        approvedAt: reconciliation!.approvedAt!,
      },
    },
  };
}

export function buildTarsOperationInput(
  operationType: TarsOperationTypeKey,
  row: TarsContractRow,
  options: {
    correlationSubject?: string;
    externalRentalDid?: string | null;
  } = {},
): TarsOperationInput {
  const rentalDid = options.externalRentalDid ?? row.tarsIntegration?.externalRentalDid ?? null;
  switch (operationType) {
    case "CREATE_RENTAL":
      return { operationType, payload: mapCreateRentalInput(row) };
    case "UPDATE_RENTAL":
      return {
        operationType,
        payload: mapUpdateRentalInput(row, options.correlationSubject ?? "", rentalDid),
      };
    case "RETURN_RENTAL":
      return { operationType, payload: mapReturnRentalInput(row, rentalDid) };
    case "SETTLE_RENTAL":
      return { operationType, payload: mapSettleRentalInput(row, rentalDid) };
    case "CANCEL_RENTAL":
      return { operationType, payload: mapCancelRentalInput(row, rentalDid) };
    case "REGISTER_CONTRACT":
      return { operationType, payload: mapRegisterContractInput(row) };
    case "CONTRACT_ACCEPTANCE":
      return { operationType, payload: mapContractAcceptanceInput(row) };
    case "HANDOVER":
      return { operationType, payload: mapHandoverInput(row) };
    case "RETURN_DOCUMENTATION":
      return { operationType, payload: mapReturnInput(row) };
    case "COMPLETE_CONTRACT":
      return { operationType, payload: mapCompleteContractInput(row) };
  }
}
