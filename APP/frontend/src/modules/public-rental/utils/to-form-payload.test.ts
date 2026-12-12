import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { toPublicRentalFormPayload } from "./to-form-payload.ts";
import type { PublicRentalReviewFormValues } from "../schemas/public-rental-review.schema.ts";

const base: PublicRentalReviewFormValues = {
  name: "Test User",
  mobile: "+971500000000",
  nationality: "UAE",
  address: "Dubai",
  drivingLicenseNumber: "512852",
  drivingLicenseExpiryDate: "2030-06-01",
  passportNumber: "P1234567",
  licenseDocumentId: "00000000-0000-4000-8000-000000000001",
  passportDocumentId: "00000000-0000-4000-8000-000000000002",
  dateOfBirth: "1990-01-15",
  gender: "MALE",
  identityNumber: "",
  city: "",
  country: "United Arab Emirates",
  passportIssuingCountry: "United Arab Emirates",
  passportIssueDate: "2020-01-01",
  passportExpiryDate: "2030-01-01",
  drivingLicenseIssueDate: "2019-01-01",
  drivingLicensePlaceOfIssue: "Dubai",
};

describe("toPublicRentalFormPayload", () => {
  it("maps corrected licence and passport numbers for canonical submit", () => {
    const payload = toPublicRentalFormPayload({
      ...base,
      drivingLicenseNumber: "5128524",
      passportNumber: "P1234568",
    });
    assert.equal(payload.drivingLicenseNumber, "5128524");
    assert.equal(payload.passportNumber, "P1234568");
    assert.equal(payload.name, "Test User");
    assert.equal("passportFullName" in payload, false);
  });

  it("carries the TARS intake fields and OCR extraction mirrors", () => {
    const payload = toPublicRentalFormPayload(base);
    assert.equal(payload.gender, "MALE");
    assert.equal(payload.dateOfBirth, "1990-01-15");
    assert.equal(payload.country, "United Arab Emirates");
    assert.equal(payload.passportIssuingCountry, "United Arab Emirates");
    assert.equal(payload.passportIssueDate, "2020-01-01");
    assert.equal(payload.passportExpiryDate, "2030-01-01");
    assert.equal(payload.drivingLicenseIssueDate, "2019-01-01");
    assert.equal(payload.drivingLicensePlaceOfIssue, "Dubai");
    assert.equal(payload.passportSex, "MALE");
    assert.equal(payload.passportNationality, "UAE");
    assert.equal(payload.passportDateOfBirth, "1990-01-15");
    assert.equal(payload.licenseDateOfBirth, "1990-01-15");
  });

  it("drops empty optional values instead of posting blank strings", () => {
    const payload = toPublicRentalFormPayload({
      ...base,
      identityNumber: "",
      city: "",
      passportIssueDate: "",
      region: undefined,
    });
    assert.equal("identityNumber" in payload, false);
    assert.equal("city" in payload, false);
    assert.equal("passportIssueDate" in payload, false);
    assert.equal("region" in payload, false);
  });
});
