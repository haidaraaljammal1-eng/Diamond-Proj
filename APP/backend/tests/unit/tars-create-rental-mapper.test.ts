import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { mapCreateRentalInput, type TarsContractRow } from "src/modules/integrations/tars/tars.mapper";

/**
 * Minimal row satisfying everything mapCreateRentalInput reads. Cast through
 * unknown: the mapper is pure, so a structural stub beats a Prisma fixture.
 */
function stubRow(overrides: {
  customer?: Record<string, unknown> | null;
  passport?: Record<string, unknown> | null;
  licenseOcr?: Record<string, unknown> | null;
}): TarsContractRow {
  const { customer = {}, passport = null, licenseOcr = null } = overrides;
  return {
    id: "contract-1",
    contractNumber: "DE-1",
    activatedAt: new Date("2026-12-12T09:00:00.000Z"),
    endAt: new Date("2026-12-14T09:00:00.000Z"),
    company: { id: 1, code: "UNIQUE" },
    customer: {
      id: 7,
      name: "Khaled Mohammad",
      type: "INDIVIDUAL",
      mobile: "+971500000000",
      email: null,
      nationality: "Indian",
      identityNumber: null,
      passportNumber: "P1234567",
      address: "Dubai - Al Quoz",
      drivingLicenseNumber: "5128524",
      drivingLicenseExpiry: new Date("2030-06-01T12:00:00.000Z"),
      dateOfBirth: new Date("1990-01-15T12:00:00.000Z"),
      gender: null,
      drivingLicenseIssueDate: null,
      drivingLicensePlaceOfIssue: null,
      passportIssueDate: new Date("2020-03-01T12:00:00.000Z"),
      passportExpiryDate: new Date("2030-03-01T12:00:00.000Z"),
      passportIssuingCountry: "India",
      city: "Dubai",
      region: "Dubai",
      country: "India",
      renterCategory: null,
      ...customer,
    },
    passportExtractions: passport ? [passport] : [],
    drivingLicenseExtractions: licenseOcr ? [licenseOcr] : [],
    licenseVerifications: [],
    vehicle: {
      id: 3,
      vehicleName: "Patrol",
      model: null,
      modelYear: 2024,
      plateNumber: "A 12345",
      vin: null,
      color: null,
      tarsIntegrations: [],
    },
    officialReviewDraft: null,
    carOut: { fuelOut: "3/4", mileageOut: 120, performedBy: { tarsEmployeeName: null } },
  } as unknown as TarsContractRow;
}

describe("mapCreateRentalInput renter category", () => {
  test("stored category wins over derivation (staff override)", () => {
    const payload = mapCreateRentalInput(
      stubRow({
        customer: {
          renterCategory: "GCC",
          // Derivation alone would say RESIDENT (Emirates ID present).
          identityNumber: "784-1990-1234567-1",
          nationality: "Indian",
        },
      }),
    );
    assert.equal(payload.customer.category, "GCC");
  });

  test("null stored category falls back to derivation", () => {
    const payload = mapCreateRentalInput(
      stubRow({
        customer: { renterCategory: null, identityNumber: "784-1", nationality: "Indian" },
      }),
    );
    assert.equal(payload.customer.category, "RESIDENT");
    const tourist = mapCreateRentalInput(stubRow({}));
    assert.equal(tourist.customer.category, "TOURIST");
  });

  test("foreign stored values are ignored in favor of derivation", () => {
    const payload = mapCreateRentalInput(
      stubRow({ customer: { renterCategory: "VISITOR", nationality: "Saudi Arabia" } }),
    );
    assert.equal(payload.customer.category, "GCC");
  });
});

describe("mapCreateRentalInput customer hydration", () => {
  test("structured address parts and customer passport fallback hydrate the payload", () => {
    const payload = mapCreateRentalInput(stubRow({}));
    assert.equal(payload.customer.city, "Dubai");
    assert.equal(payload.customer.region, "Dubai");
    assert.equal(payload.customer.country, "India");
    assert.equal(payload.customer.passportIssueDate, "2020-03-01");
    assert.equal(payload.customer.passportExpiryDate, "2030-03-01");
    assert.equal(payload.customer.passportIssuer, "India");
  });

  test("OCR extraction values take precedence over customer columns", () => {
    const payload = mapCreateRentalInput(
      stubRow({
        passport: {
          firstName: "Khaled",
          lastName: "Mohammad",
          sex: "M",
          nationality: "Indian",
          passportNumber: "P999",
          passportIssueDate: new Date("2021-01-01T12:00:00.000Z"),
          passportExpiryDate: new Date("2031-01-01T12:00:00.000Z"),
          issuingCountry: "ARE",
          dateOfBirth: null,
        },
        customer: { gender: "FEMALE" },
      }),
    );
    assert.equal(payload.customer.passportNumber, "P999");
    assert.equal(payload.customer.passportIssueDate, "2021-01-01");
    assert.equal(payload.customer.passportIssuer, "ARE");
    assert.equal(payload.customer.gender, "MALE");
  });

  test("gender falls back to the stored customer value without passport OCR", () => {
    const payload = mapCreateRentalInput(stubRow({ customer: { gender: "FEMALE" } }));
    assert.equal(payload.customer.gender, "FEMALE");
  });
});
