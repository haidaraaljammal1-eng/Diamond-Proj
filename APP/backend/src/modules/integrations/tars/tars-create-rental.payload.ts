/**
 * Typed CREATE_RENTAL job payload (single-job Car-Out design).
 *
 * The payload is built server-side at Car-Out completion time (see
 * tars.mapper.ts `mapCreateRentalInput`) and enqueued verbatim on the portal
 * job. The worker never receives bare Diamond IDs for the create wizard: every
 * value the portal form needs is hydrated here, in the backend process.
 *
 * When a required field cannot be hydrated, the payload still enqueues with a
 * precise `missing` list; the worker parks the job on the existing
 * WAITING_INPUT path (stage MISSING_INPUT) instead of failing silently.
 */

export const CREATE_RENTAL_PAYLOAD_SCHEMA = "tars.create-rental.v1" as const;

/** Job stage for the single-submit create wizard (replaces OPEN/ATTACH_RENTER). */
export const CREATE_RENTAL_STAGE = "CREATE" as const;

/** WAITING_INPUT stage when required fields are missing from the payload. */
export const CREATE_RENTAL_MISSING_INPUT_STAGE = "MISSING_INPUT" as const;

export type TarsRenterCategory = "TOURIST" | "RESIDENT" | "GCC";

/** Stored category (Customer.renterCategory) parsed back to the union; null when foreign. */
export function parseRenterCategory(value: string | null | undefined): TarsRenterCategory | null {
  const normalized = (value ?? "").trim().toUpperCase();
  if (normalized === "TOURIST" || normalized === "RESIDENT" || normalized === "GCC") {
    return normalized;
  }
  return null;
}

export interface TarsCreateRentalCustomerPayload {
  firstName: string | null;
  lastName: string | null;
  /** Normalized "MALE" | "FEMALE" (from passport OCR sex). */
  gender: string | null;
  /** Calendar date YYYY-MM-DD. */
  dateOfBirth: string | null;
  nationality: string | null;
  category: TarsRenterCategory;
  /** Mobile with country code (Diamond normalized form, digits/+). */
  mobile: string | null;
  address: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
  passportNumber: string | null;
  passportIssueDate: string | null;
  passportExpiryDate: string | null;
  passportIssuer: string | null;
  /** Emirates ID (Diamond Customer.identityNumber). */
  emiratesId: string | null;
  licenseNumber: string | null;
  licenseIssueDate: string | null;
  licenseExpiryDate: string | null;
  licensePlaceOfIssue: string | null;
}

export interface TarsCreateRentalVehiclePayload {
  plateNumber: string | null;
  /** Staff-set official-contract plate code, when reviewed. */
  plateCode: string | null;
}

export interface TarsCreateRentalPayload {
  schema: typeof CREATE_RENTAL_PAYLOAD_SCHEMA;
  company: { companyId: number; companyCode: string };
  contract: { contractId: string; contractNumber: string };
  customer: TarsCreateRentalCustomerPayload;
  vehicle: TarsCreateRentalVehiclePayload;
  agreement: {
    /** Real handover time (Contract.activatedAt), ISO. */
    startAt: string | null;
    endAt: string | null;
  };
  /** Car-Out fuel reading mapped to the portal's x/8 slider (0-8). */
  fuelOutEighths: number | null;
  mileageOut: number | null;
  contractPdf: { contractNumber: string };
  additionalDriver?: { name: string | null; nationality: string | null; license: string | null };
  employeeUserId?: number;
  employeeTarsName: string | null;
  /** Precise list of required fields that could not be hydrated. */
  missing: string[];
}

/** Diamond fuel levels map 1:1 onto the portal's x/8 slider. */
const FUEL_TO_EIGHTHS: Record<string, number> = {
  F: 8,
  "7/8": 7,
  "3/4": 6,
  "5/8": 5,
  "1/2": 4,
  "3/8": 3,
  "1/4": 2,
  "1/8": 1,
  E: 0,
  // Legacy free-text aliases seen on historical rows.
  FULL: 8,
  EMPTY: 0,
};

export function fuelLevelToEighths(fuel: string | null | undefined): number | null {
  const key = (fuel ?? "").trim().toUpperCase();
  if (!key) return null;
  return FUEL_TO_EIGHTHS[key] ?? null;
}

const GCC_NATIONALITY_TOKENS = new Set([
  "AE",
  "UAE",
  "UNITED ARAB EMIRATES",
  "EMIRATI",
  "SA",
  "SAUDI",
  "SAUDI ARABIA",
  "QA",
  "QATAR",
  "QATARI",
  "KW",
  "KUWAIT",
  "KUWAITI",
  "BH",
  "BAHRAIN",
  "BAHRAINI",
  "OM",
  "OMAN",
  "OMANI",
]);

/**
 * Customer category derivation (agreed rule):
 * Emirates ID present => Resident; GCC nationality => GCC; otherwise Tourist.
 */
export function deriveRenterCategory(input: {
  emiratesId: string | null;
  nationality: string | null;
}): TarsRenterCategory {
  if (input.emiratesId && input.emiratesId.trim()) return "RESIDENT";
  const nationality = (input.nationality ?? "").trim().toUpperCase();
  if (nationality && GCC_NATIONALITY_TOKENS.has(nationality)) return "GCC";
  return "TOURIST";
}

/** Passport sex ("M"/"F" or full words) normalized to "MALE" | "FEMALE". */
export function normalizeGender(sex: string | null | undefined): string | null {
  const value = (sex ?? "").trim().toUpperCase();
  if (!value) return null;
  if (value === "M" || value === "MALE") return "MALE";
  if (value === "F" || value === "FEMALE") return "FEMALE";
  return null;
}

function blank(value: unknown): boolean {
  return value === null || value === undefined || (typeof value === "string" && !value.trim());
}

/**
 * Required fields for the single create wizard. Passport details are required
 * for tourists only; an Emirates ID is required for residents (it is also what
 * classifies them). Unknown category requirements block execution.
 */
export function createRentalMissingFields(payload: TarsCreateRentalPayload): string[] {
  const required: Array<[string, unknown]> = [
    ["contract.contractNumber", payload.contract.contractNumber],
    ["employeeTarsName", payload.employeeTarsName],
    ["customer.nationality", payload.customer.nationality],
    ["customer.address", payload.customer.address],
    ["customer.licensePlaceOfIssue", payload.customer.licensePlaceOfIssue],
    ["agreement.endAt", payload.agreement.endAt],
    ["vehicle.plateCode", payload.vehicle.plateCode],
    ["customer.firstName", payload.customer.firstName],
    ["customer.lastName", payload.customer.lastName],
    ["customer.gender", payload.customer.gender],
    ["customer.dateOfBirth", payload.customer.dateOfBirth],
    ["customer.mobile", payload.customer.mobile],
    ["customer.licenseNumber", payload.customer.licenseNumber],
    ["customer.licenseExpiryDate", payload.customer.licenseExpiryDate],
    ["vehicle.plateNumber", payload.vehicle.plateNumber],
    ["agreement.startAt", payload.agreement.startAt],
    ["fuelOutEighths", payload.fuelOutEighths],
    ["mileageOut", payload.mileageOut],
  ];
  if (payload.customer.category === "TOURIST") {
    required.push(
      ["customer.passportIssueDate", payload.customer.passportIssueDate],
      ["customer.passportNumber", payload.customer.passportNumber],
      ["customer.passportExpiryDate", payload.customer.passportExpiryDate],
      ["customer.passportIssuer", payload.customer.passportIssuer],
    );
  }
  if (payload.customer.category === "RESIDENT") {
    required.push(["customer.emiratesId", payload.customer.emiratesId]);
  }
  if (payload.customer.category === "GCC") {
    required.push(["customer.gccId", payload.customer.emiratesId]);
  }
  const missing = required.filter(([, value]) => blank(value)).map(([field]) => field);
  const d = payload.additionalDriver;
  if (d && (!d.name?.trim() || !d.nationality?.trim() || !d.license?.trim()))
    missing.push("additionalDriver");
  const fuel = payload.fuelOutEighths;
  if (fuel !== null && (!Number.isInteger(fuel) || fuel < 1 || fuel > 8))
    missing.push("fuelOutEighths");
  if (payload.customer.mobile && !uaeMobile(payload.customer.mobile)) missing.push("customer.mobile");
  const { startAt, endAt } = payload.agreement;
  if (startAt && endAt && !(Date.parse(endAt) > Date.parse(startAt))) missing.push("agreement.endAt");
  return [...new Set(missing)];
}
export function uaeMobile(input: string) {
  const clean = input.replace(/[()\s-]/g, "");
  return /^(?:\+971|00971|971|0)?(5\d{8})$/.exec(clean)?.[1] ?? null;
}

/** Parses a stored portal-job payload back into the typed shape (null when foreign). */
export function readCreateRentalJobPayload(raw: unknown): TarsCreateRentalPayload | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  if (row.schema !== CREATE_RENTAL_PAYLOAD_SCHEMA) return null;
  const company = row.company as Record<string, unknown> | undefined;
  const contract = row.contract as Record<string, unknown> | undefined;
  const customer = row.customer as Record<string, unknown> | undefined;
  const vehicle = row.vehicle as Record<string, unknown> | undefined;
  const agreement = row.agreement as Record<string, unknown> | undefined;
  const contractPdf = row.contractPdf as Record<string, unknown> | undefined;
  if (!company || !contract || !customer || !vehicle || !agreement || !contractPdf) return null;
  if (typeof company.companyId !== "number") return null;
  if (typeof contract.contractId !== "string" || typeof contract.contractNumber !== "string") {
    return null;
  }
  const str = (value: unknown): string | null => (typeof value === "string" ? value : null);
  const num = (value: unknown): number | null => (typeof value === "number" ? value : null);
  const category = customer.category;
  if (!["TOURIST", "RESIDENT", "GCC"].includes(String(category)) || typeof category !== "string")
    return null;
  const d = row.additionalDriver as Record<string, unknown> | undefined;
  const missing = Array.isArray(row.missing) ? row.missing.filter((m) => typeof m === "string") : [];
  return {
    schema: CREATE_RENTAL_PAYLOAD_SCHEMA,
    company: {
      companyId: company.companyId,
      companyCode: typeof company.companyCode === "string" ? company.companyCode : "",
    },
    contract: { contractId: contract.contractId, contractNumber: contract.contractNumber },
    customer: {
      firstName: str(customer.firstName),
      lastName: str(customer.lastName),
      gender: str(customer.gender),
      dateOfBirth: str(customer.dateOfBirth),
      nationality: str(customer.nationality),
      category: category as TarsRenterCategory,
      mobile: str(customer.mobile),
      address: str(customer.address),
      city: str(customer.city),
      region: str(customer.region),
      country: str(customer.country),
      passportNumber: str(customer.passportNumber),
      passportIssueDate: str(customer.passportIssueDate),
      passportExpiryDate: str(customer.passportExpiryDate),
      passportIssuer: str(customer.passportIssuer),
      emiratesId: str(customer.emiratesId),
      licenseNumber: str(customer.licenseNumber),
      licenseIssueDate: str(customer.licenseIssueDate),
      licenseExpiryDate: str(customer.licenseExpiryDate),
      licensePlaceOfIssue: str(customer.licensePlaceOfIssue),
    },
    vehicle: { plateNumber: str(vehicle.plateNumber), plateCode: str(vehicle.plateCode) },
    agreement: { startAt: str(agreement.startAt), endAt: str(agreement.endAt) },
    fuelOutEighths: num(row.fuelOutEighths),
    mileageOut: num(row.mileageOut),
    contractPdf: {
      contractNumber:
        typeof contractPdf.contractNumber === "string"
          ? contractPdf.contractNumber
          : contract.contractNumber,
    },
    ...(d
      ? {
          additionalDriver: {
            name: str(d.name),
            nationality: str(d.nationality),
            license: str(d.license),
          },
        }
      : {}),
    ...(typeof row.employeeUserId === "number" ? { employeeUserId: row.employeeUserId } : {}),
    employeeTarsName: str(row.employeeTarsName),
    missing: missing as string[],
  };
}
