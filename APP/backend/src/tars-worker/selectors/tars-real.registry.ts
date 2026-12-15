/** Discovery evidence status for the ELITE supervised session (Dec 2025). UNIQUE not verified. */
export type SelectorEvidence = "candidate" | "unverified" | "synthetic-only";

export const TARS_REAL_PORTAL_PROFILE_HASH =
  "sha256:8f2c9e1b4a6d0e3f7c5b2a9184d6e0f3c1b9a7d5e4f8261730495a8b7c6d5e4";

export const TARS_REAL_PORTAL_ORIGIN = "https://tars.rta.ae";
export const TARS_IDP_ORIGIN = "https://login.rta.ae";

export interface SelectorRegistryEntry {
  key: string;
  evidence: SelectorEvidence;
  note?: string;
}

/** Registry for acceptance reporting — not used at runtime beyond tests/docs sync. */
export const TARS_REAL_SELECTOR_REGISTRY: SelectorRegistryEntry[] = [
  { key: "loginUsername", evidence: "candidate" },
  { key: "loginPassword", evidence: "candidate" },
  { key: "loginSubmit", evidence: "candidate" },
  { key: "otpDeliveryMobile", evidence: "candidate" },
  { key: "otpDeliveryEmail", evidence: "candidate" },
  { key: "otpSend", evidence: "candidate" },
  { key: "otpInput", evidence: "candidate" },
  { key: "otpSubmit", evidence: "candidate" },
  { key: "dashboardHeading", evidence: "candidate" },
  { key: "logoutControl", evidence: "candidate" },
  { key: "contractSearch", evidence: "candidate" },
  { key: "contractListReceipt", evidence: "unverified", note: "List column for receipt/ref not office-verified" },
  { key: "contractListStatus", evidence: "unverified", note: "List column for contract status not office-verified" },
  { key: "createNewB2cLink", evidence: "candidate" },
  { key: "vehicleSearch", evidence: "candidate" },
  { key: "createAddNewCustomer", evidence: "candidate" },
  { key: "createRentalFile", evidence: "candidate", note: "input#file-input reused per wizard step" },
  { key: "createRentalLocation", evidence: "candidate" },
  { key: "closeSalikExpand", evidence: "unverified", note: "Salik row DOM not fully recorded" },
  { key: "closeSalikTransactionId", evidence: "unverified" },
  { key: "createPassportNumberPart2", evidence: "unverified", note: "Single #passport observed; split not confirmed on live form" },
  { key: "createLicenseNumberPart2", evidence: "unverified" },
  { key: "createStep4Confirm", evidence: "unverified", note: "No modal observed on ELITE session between steps 4–5" },
  { key: "createInternationalDrivingLicense", evidence: "unverified", note: "Conditional by category" },
  { key: "gccLicenseIssuingCountry", evidence: "candidate", note: "Duplicate #gcc_id_issued_country — scope by label container" },
];

export function unverifiedRealSelectorKeys(): string[] {
  return TARS_REAL_SELECTOR_REGISTRY.filter((e) => e.evidence === "unverified").map((e) => e.key);
}