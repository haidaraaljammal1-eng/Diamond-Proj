/**
 * Renter category derivation for the intake form — mirrors the backend rule in
 * APP/backend/src/modules/integrations/tars/tars-create-rental.payload.ts:
 * Emirates ID present => RESIDENT; GCC nationality => GCC; else TOURIST.
 * Keep the token set in sync with the backend.
 */
export type RenterCategory = "TOURIST" | "RESIDENT" | "GCC";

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

export function deriveRenterCategory(input: {
  emiratesId: string | null | undefined;
  nationality: string | null | undefined;
}): RenterCategory {
  if (input.emiratesId && input.emiratesId.trim()) return "RESIDENT";
  const nationality = (input.nationality ?? "").trim().toUpperCase();
  if (nationality && GCC_NATIONALITY_TOKENS.has(nationality)) return "GCC";
  return "TOURIST";
}
