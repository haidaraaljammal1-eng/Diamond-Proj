import type { PublicRentalContext } from "../types/public-rental.types";
import type { PublicRentalReviewFormValues } from "../schemas/public-rental-review.schema";
import { TARS_EMIRATES, TARS_GENDERS, type TarsGender } from "../constants/tars-intake.ts";
import { mapToTarsCountry } from "./map-country.ts";
import { resolvePublicRentalFormDefaults } from "./public-rental-form-prefill.ts";

function trimOrEmpty(value: string | null | undefined): string {
  return value?.trim() ?? "";
}

function resolveOcrPassportNumber(context: PublicRentalContext): string {
  const passport = context.identity?.passport.fields;
  return trimOrEmpty(passport?.passportNumber) || trimOrEmpty(context.customer?.passportNumber);
}

function resolveOcrLicenseNumber(context: PublicRentalContext): string {
  const license = context.licenseVerification;
  const extraction = context.drivingLicenseExtraction?.fields;
  return (
    trimOrEmpty(license.licenseNumber) ||
    trimOrEmpty(extraction?.licenseNumber.value) ||
    trimOrEmpty(context.customer?.drivingLicenseNumber)
  );
}

function resolveOcrLicenseExpiry(context: PublicRentalContext): string {
  const license = context.licenseVerification;
  const extraction = context.drivingLicenseExtraction?.fields;
  return (
    trimOrEmpty(license.expiryDate) ||
    trimOrEmpty(extraction?.expiryDate.value) ||
    trimOrEmpty(context.customer?.drivingLicenseExpiry)
  );
}

/** Passport OCR sex ("M"/"F"/full words) normalized to the TARS gender select value. */
function normalizeTarsGender(sex: string | null | undefined): TarsGender | undefined {
  const value = (sex ?? "").trim().toUpperCase();
  if (value === "M" || value === "MALE") return "MALE";
  if (value === "F" || value === "FEMALE") return "FEMALE";
  return undefined;
}

function resolveRegion(value: string | null | undefined): (typeof TARS_EMIRATES)[number] | undefined {
  const trimmed = (value ?? "").trim();
  return (TARS_EMIRATES as readonly string[]).find((e) => e === trimmed) as
    | (typeof TARS_EMIRATES)[number]
    | undefined;
}

export function resolveRenterReviewDefaults(context: PublicRentalContext): PublicRentalReviewFormValues {
  const personal = resolvePublicRentalFormDefaults(context);
  const passport = context.identity?.passport.fields ?? null;
  const extraction = context.drivingLicenseExtraction?.fields ?? null;
  const customer = context.customer;

  const gender =
    normalizeTarsGender(passport?.sex) ??
    (TARS_GENDERS as readonly string[]).find((g) => g === customer?.gender) as
      | TarsGender
      | undefined;

  return {
    ...personal,
    licenseDocumentId: context.licenseVerification.activeDocumentId ?? undefined,
    passportDocumentId: context.identity?.passport.activeDocumentId ?? undefined,
    passportNumber: resolveOcrPassportNumber(context),
    drivingLicenseNumber: resolveOcrLicenseNumber(context),
    drivingLicenseExpiryDate: resolveOcrLicenseExpiry(context),
    gender,
    dateOfBirth:
      trimOrEmpty(passport?.dateOfBirth) ||
      trimOrEmpty(extraction?.dateOfBirth.value) ||
      trimOrEmpty(customer?.dateOfBirth),
    identityNumber: trimOrEmpty(customer?.identityNumber),
    city: trimOrEmpty(customer?.city),
    region: resolveRegion(customer?.region),
    // Free-text nationality maps onto the portal's country list; when nothing
    // matches, the renter picks from the searchable dropdown.
    country:
      mapToTarsCountry(customer?.country) ??
      mapToTarsCountry(personal.nationality) ??
      mapToTarsCountry(passport?.nationality) ??
      mapToTarsCountry(extraction?.nationality.value) ??
      "",
    passportIssuingCountry:
      mapToTarsCountry(passport?.issuingCountry) ??
      mapToTarsCountry(customer?.passportIssuingCountry) ??
      "",
    passportIssueDate:
      trimOrEmpty(passport?.passportIssueDate) || trimOrEmpty(customer?.passportIssueDate),
    passportExpiryDate:
      trimOrEmpty(passport?.passportExpiryDate) || trimOrEmpty(customer?.passportExpiryDate),
    drivingLicenseIssueDate:
      trimOrEmpty(extraction?.issueDate.value) || trimOrEmpty(customer?.drivingLicenseIssueDate),
    drivingLicensePlaceOfIssue:
      trimOrEmpty(extraction?.placeOfIssue.value) ||
      trimOrEmpty(customer?.drivingLicensePlaceOfIssue),
  };
}

export function renterReviewMountKey(context: PublicRentalContext): string {
  const passport = context.identity?.passport.fields;
  const ids = [
    context.licenseVerification.activeDocumentId,
    context.identity?.passport.activeDocumentId,
    context.licenseVerification.licenseNumber,
    passport?.passportNumber,
    passport?.sex,
    passport?.dateOfBirth,
    passport?.passportIssueDate,
    passport?.passportExpiryDate,
    passport?.issuingCountry,
    context.drivingLicenseExtraction?.fields.issueDate.value,
  ]
    .filter(Boolean)
    .join("|");
  return `review-${context.contract.contractNumber}-${ids}`;
}
