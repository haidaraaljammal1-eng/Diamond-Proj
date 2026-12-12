import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  RENTER_TARS_FIELD_NAMES,
  renterTarsDisplayValue,
  renterTarsEditFields,
} from "./renter-tars-fields.ts";
import { publicRentalReviewFormSchema } from "../schemas/public-rental-review.schema.ts";

const identity = (key: string) => key;

describe("renter TARS intake fields", () => {
  it("exposes the wizard fields in fixed order", () => {
    assert.deepEqual(RENTER_TARS_FIELD_NAMES, [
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
    ]);
  });

  it("renders gender/region/country as selects and lookups as searchable", () => {
    const fields = renterTarsEditFields(identity);
    assert.equal(fields.length, RENTER_TARS_FIELD_NAMES.length);
    const byName = new Map(fields.map((f) => [f.name, f]));
    assert.equal(byName.get("gender")?.type, "select");
    assert.equal(byName.get("region")?.type, "select");
    const country = byName.get("country");
    assert.equal(country?.type, "select");
    assert.equal(country && "searchable" in country ? country.searchable : false, true);
    const issuer = byName.get("passportIssuingCountry");
    assert.equal(issuer?.type, "select");
    assert.equal(issuer && "searchable" in issuer ? issuer.searchable : false, true);
    assert.equal(byName.get("dateOfBirth")?.type, "text");
    assert.equal(byName.get("city")?.type, "text");
  });

  it("translates the gender code for the summary and passes dates through", () => {
    assert.equal(renterTarsDisplayValue("gender", "MALE", identity), "fields.genderMale");
    assert.equal(renterTarsDisplayValue("gender", "FEMALE", identity), "fields.genderFemale");
    assert.equal(renterTarsDisplayValue("dateOfBirth", "1990-01-15", identity), "1990-01-15");
    assert.equal(renterTarsDisplayValue("city", "", identity), "—");
  });
});

function baseValues(overrides: Record<string, unknown> = {}) {
  return {
    name: "Test User",
    mobile: "+971500000000",
    nationality: "Indian",
    address: "",
    drivingLicenseNumber: "5128524",
    drivingLicenseExpiryDate: "2030-06-01",
    passportNumber: "P1234567",
    dateOfBirth: "1990-01-15",
    gender: "MALE",
    identityNumber: "",
    city: "",
    country: "India",
    passportIssuingCountry: "India",
    passportIssueDate: "2020-01-01",
    passportExpiryDate: "2030-01-01",
    drivingLicenseIssueDate: "",
    drivingLicensePlaceOfIssue: "",
    ...overrides,
  };
}

function issuePaths(result: {
  success: boolean;
  error?: { issues: { path: PropertyKey[] }[] };
}) {
  return (result.error?.issues ?? []).map((i) => i.path.join("."));
}

describe("renter form category-gated validation", () => {
  it("tourist needs passport number, expiry and issuer", () => {
    const result = publicRentalReviewFormSchema.safeParse(
      baseValues({ passportNumber: "", passportExpiryDate: "", passportIssuingCountry: "" }),
    );
    assert.equal(result.success, false);
    assert.deepEqual(issuePaths(result).sort(), [
      "passportExpiryDate",
      "passportIssuingCountry",
      "passportNumber",
    ]);
  });

  it("tourist with complete passport details passes", () => {
    const result = publicRentalReviewFormSchema.safeParse(baseValues());
    assert.equal(result.success, true, JSON.stringify(result.error?.issues));
  });

  it("resident needs the Emirates ID, not passport details", () => {
    const result = publicRentalReviewFormSchema.safeParse(
      baseValues({
        identityNumber: "784-1990-1234567-1",
        passportNumber: "",
        passportExpiryDate: "",
        passportIssuingCountry: "",
      }),
    );
    assert.equal(result.success, true, JSON.stringify(result.error?.issues));
  });

  it("a blank emirates id falls back to the tourist rule", () => {
    // Blank identity number falls back to TOURIST, which then requires passport data.
    const result = publicRentalReviewFormSchema.safeParse(
      baseValues({ identityNumber: "   ", passportNumber: "P1234567" }),
    );
    assert.equal(result.success, true, JSON.stringify(result.error?.issues));
  });

  it("GCC national needs neither passport nor emirates id", () => {
    const result = publicRentalReviewFormSchema.safeParse(
      baseValues({
        nationality: "Saudi Arabia",
        passportNumber: "",
        passportExpiryDate: "",
        passportIssuingCountry: "",
      }),
    );
    assert.equal(result.success, true, JSON.stringify(result.error?.issues));
  });

  it("gender is always required", () => {
    const result = publicRentalReviewFormSchema.safeParse(baseValues({ gender: undefined }));
    assert.equal(result.success, false);
    assert.ok(issuePaths(result).includes("gender"));
  });
});
