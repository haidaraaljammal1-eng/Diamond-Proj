import type { PublicRentalFormPayload } from "../types/public-rental.types";
import type { PublicRentalReviewFormValues } from "../schemas/public-rental-review.schema";

function optionalTrim(value: string | undefined): string | undefined {
  const trimmed = (value ?? "").trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/** Final reviewed values for POST /form (canonical identity boundary). */
export function toPublicRentalFormPayload(values: PublicRentalReviewFormValues): PublicRentalFormPayload {
  const payload: PublicRentalFormPayload = {
    name: values.name.trim(),
    mobile: values.mobile.trim(),
    nationality: values.nationality.trim(),
    passportNumber: optionalTrim(values.passportNumber),
    address: optionalTrim(values.address),
    gender: values.gender,
    dateOfBirth: optionalTrim(values.dateOfBirth),
    identityNumber: optionalTrim(values.identityNumber),
    city: optionalTrim(values.city),
    ...(values.region ? { region: values.region } : {}),
    country: optionalTrim(values.country),
    licenseDocumentId: values.licenseDocumentId,
    passportDocumentId: values.passportDocumentId,
    drivingLicenseNumber: values.drivingLicenseNumber.trim(),
    drivingLicenseExpiryDate: values.drivingLicenseExpiryDate.trim(),
    drivingLicenseIssueDate: optionalTrim(values.drivingLicenseIssueDate),
    drivingLicensePlaceOfIssue: optionalTrim(values.drivingLicensePlaceOfIssue),
    // Extraction mirrors keep the OCR rows canonical with the reviewed values.
    passportIssueDate: optionalTrim(values.passportIssueDate),
    passportExpiryDate: optionalTrim(values.passportExpiryDate),
    passportIssuingCountry: optionalTrim(values.passportIssuingCountry),
    passportNationality: values.nationality.trim(),
    passportDateOfBirth: optionalTrim(values.dateOfBirth),
    passportSex: values.gender,
    licenseDateOfBirth: optionalTrim(values.dateOfBirth),
  };
  // Undefined optionals are omitted entirely instead of posting blank values.
  return Object.fromEntries(
    Object.entries(payload).filter(([, value]) => value !== undefined),
  ) as PublicRentalFormPayload;
}
