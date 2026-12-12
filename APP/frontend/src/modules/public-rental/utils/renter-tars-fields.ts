import type { FormField } from "@/shared/components/forms/form-builder";
import type { SelectOption } from "@/shared/components/ui/select";
import { TARS_COUNTRIES, TARS_EMIRATES, TARS_GENDERS } from "../constants/tars-intake.ts";
import type { PublicRentalReviewFormValues } from "../schemas/public-rental-review.schema";

/**
 * TARS wizard fields collected on the renter intake form beyond the verified
 * core seven. Fixed order; rendered in the review summary and edit pane.
 */
export const RENTER_TARS_FIELD_NAMES = [
  "gender",
  "dateOfBirth",
  "identityNumber",
  "passportIssuingCountry",
  "passportIssueDate",
  "passportExpiryDate",
  "drivingLicenseIssueDate",
  "drivingLicensePlaceOfIssue",
  "city",
  "region",
  "country",
] as const satisfies readonly (keyof PublicRentalReviewFormValues)[];

export type RenterTarsFieldName = (typeof RENTER_TARS_FIELD_NAMES)[number];

type LabelKey =
  | "fields.gender"
  | "fields.dateOfBirth"
  | "fields.emiratesId"
  | "fields.passportIssuingCountry"
  | "fields.passportIssueDate"
  | "fields.passportExpiryDate"
  | "fields.drivingLicenseIssueDate"
  | "fields.drivingLicensePlaceOfIssue"
  | "fields.city"
  | "fields.region"
  | "fields.country";

const LABEL_KEYS: Record<RenterTarsFieldName, LabelKey> = {
  gender: "fields.gender",
  dateOfBirth: "fields.dateOfBirth",
  identityNumber: "fields.emiratesId",
  passportIssuingCountry: "fields.passportIssuingCountry",
  passportIssueDate: "fields.passportIssueDate",
  passportExpiryDate: "fields.passportExpiryDate",
  drivingLicenseIssueDate: "fields.drivingLicenseIssueDate",
  drivingLicensePlaceOfIssue: "fields.drivingLicensePlaceOfIssue",
  city: "fields.city",
  region: "fields.region",
  country: "fields.country",
};

export function renterTarsFieldLabel(
  name: RenterTarsFieldName,
  t: (key: string) => string,
): string {
  return t(LABEL_KEYS[name]);
}

const COUNTRY_OPTIONS: readonly SelectOption[] = TARS_COUNTRIES.map((name) => ({
  value: name,
  label: name,
}));

const EMIRATE_OPTIONS: readonly SelectOption[] = TARS_EMIRATES.map((name) => ({
  value: name,
  label: name,
}));

/** Editable fields for the review edit pane. Gender labels translate; lookups stay proper nouns. */
export function renterTarsEditFields(
  t: (key: string) => string,
): FormField<PublicRentalReviewFormValues>[] {
  const genderOptions: readonly SelectOption[] = TARS_GENDERS.map((value) => ({
    value,
    label: t(value === "MALE" ? "fields.genderMale" : "fields.genderFemale"),
  }));
  return RENTER_TARS_FIELD_NAMES.map((name) => {
    const placeholder = renterTarsFieldLabel(name, t);
    if (name === "gender") {
      return { type: "select" as const, name, options: genderOptions, placeholder, colSpan: 1 as const };
    }
    if (name === "region") {
      return { type: "select" as const, name, options: EMIRATE_OPTIONS, placeholder, colSpan: 1 as const };
    }
    if (name === "country" || name === "passportIssuingCountry") {
      return {
        type: "select" as const,
        name,
        options: COUNTRY_OPTIONS,
        placeholder,
        searchable: true,
        clearable: true,
        colSpan: 1 as const,
      };
    }
    return { type: "text" as const, name, placeholder, colSpan: 1 as const };
  });
}

/** Display value for the read-only review summary (translates the gender code). */
export function renterTarsDisplayValue(
  name: RenterTarsFieldName,
  value: string | undefined,
  t: (key: string) => string,
): string {
  const trimmed = value?.trim();
  if (!trimmed) return "—";
  if (name === "gender") {
    return t(trimmed === "MALE" ? "fields.genderMale" : "fields.genderFemale");
  }
  return trimmed;
}
