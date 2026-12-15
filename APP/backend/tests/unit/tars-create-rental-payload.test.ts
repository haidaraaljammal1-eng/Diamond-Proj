import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  CREATE_RENTAL_PAYLOAD_SCHEMA,
  createRentalMissingFields,
  deriveRenterCategory,
  fuelLevelToEighths,
  normalizeGender,
  parseRenterCategory,
  readCreateRentalJobPayload,
  type TarsCreateRentalPayload,
} from "src/modules/integrations/tars/tars-create-rental.payload";

function basePayload(): TarsCreateRentalPayload {
  return {
    schema: CREATE_RENTAL_PAYLOAD_SCHEMA,
    company: { companyId: 1, companyCode: "UNIQUE" },
    contract: { contractId: "c-1", contractNumber: "DE-1" },
    customer: {
      firstName: "Aisha",
      lastName: "Khan",
      gender: "FEMALE",
      dateOfBirth: "1998-04-12",
      nationality: "IN",
      category: "TOURIST",
      mobile: "+971500000001",
      address: "1 Street",
      city: null,
      region: null,
      country: null,
      passportNumber: "P1",
      passportIssueDate: "2020-01-01",
      passportExpiryDate: "2030-01-01",
      passportIssuer: "IN",
      emiratesId: null,
      licenseNumber: "DL-1",
      licenseIssueDate: "2019-01-01",
      licenseExpiryDate: "2029-01-01",
      licensePlaceOfIssue: "Dubai",
    },
    vehicle: { plateNumber: "A 12345", plateCode: "A" },
    agreement: { startAt: "2026-12-12T09:00:00.000Z", endAt: "2026-12-14T09:00:00.000Z" },
    fuelOutEighths: 6,
    mileageOut: 100,
    contractPdf: { contractNumber: "DE-1" },
    employeeTarsName: "Omar Staff",
    missing: [],
  };
}

describe("fuel mapping to the portal x/8 slider", () => {
  test("every Diamond fuel level maps to eighths", () => {
    assert.equal(fuelLevelToEighths("F"), 8);
    assert.equal(fuelLevelToEighths("7/8"), 7);
    assert.equal(fuelLevelToEighths("3/4"), 6);
    assert.equal(fuelLevelToEighths("5/8"), 5);
    assert.equal(fuelLevelToEighths("1/2"), 4);
    assert.equal(fuelLevelToEighths("3/8"), 3);
    assert.equal(fuelLevelToEighths("1/4"), 2);
    assert.equal(fuelLevelToEighths("1/8"), 1);
    assert.equal(fuelLevelToEighths("E"), 0);
    assert.equal(fuelLevelToEighths("FULL"), 8);
    assert.equal(fuelLevelToEighths(null), null);
    assert.equal(fuelLevelToEighths("nonsense"), null);
  });
});

describe("renter category derivation", () => {
  test("Emirates ID => Resident, GCC nationality => GCC, else Tourist", () => {
    assert.equal(deriveRenterCategory({ emiratesId: "784-1", nationality: "IN" }), "RESIDENT");
    assert.equal(deriveRenterCategory({ emiratesId: null, nationality: "AE" }), "GCC");
    assert.equal(deriveRenterCategory({ emiratesId: null, nationality: "Saudi Arabia" }), "GCC");
    assert.equal(deriveRenterCategory({ emiratesId: null, nationality: "IN" }), "TOURIST");
    assert.equal(deriveRenterCategory({ emiratesId: null, nationality: null }), "TOURIST");
  });
});

describe("gender normalization", () => {
  test("passport sex maps to MALE/FEMALE", () => {
    assert.equal(normalizeGender("M"), "MALE");
    assert.equal(normalizeGender("f"), "FEMALE");
    assert.equal(normalizeGender("MALE"), "MALE");
    assert.equal(normalizeGender(null), null);
    assert.equal(normalizeGender("X"), null);
  });
});

describe("missing-field computation", () => {
  test("complete payload has no missing fields", () => {
    assert.deepEqual(createRentalMissingFields(basePayload()), []);
  });

  test("tourist without passport details lists them precisely", () => {
    const p = basePayload();
    p.customer.passportNumber = null;
    p.customer.passportExpiryDate = null;
    p.customer.passportIssuer = null;
    assert.deepEqual(createRentalMissingFields(p), [
      "customer.passportNumber",
      "customer.passportExpiryDate",
      "customer.passportIssuer",
    ]);
  });

  test("resident requires the Emirates ID, not a passport", () => {
    const p = basePayload();
    p.customer.category = "RESIDENT";
    p.customer.passportNumber = null;
    p.customer.passportExpiryDate = null;
    p.customer.passportIssuer = null;
    p.customer.emiratesId = null;
    assert.deepEqual(createRentalMissingFields(p), ["customer.emiratesId"]);
  });

  test("agreement start (activatedAt) and fuel are required", () => {
    const p = basePayload();
    p.agreement.startAt = null;
    p.fuelOutEighths = null;
    assert.deepEqual(createRentalMissingFields(p), ["agreement.startAt", "fuelOutEighths"]);
  });

  test("odometer is required and is not skipped when absent", () => {
    const p = basePayload();
    p.mileageOut = null;
    assert.ok(createRentalMissingFields(p).includes("mileageOut"));
  });

  test("GCC identity is required from the stored identity number", () => {
    const p = basePayload();
    p.customer.category = "GCC";
    p.customer.emiratesId = null;
    assert.ok(createRentalMissingFields(p).includes("customer.gccId"));
  });

  test("employee TARS name is required", () => {
    const p = basePayload();
    p.employeeTarsName = null;
    assert.deepEqual(createRentalMissingFields(p), ["employeeTarsName"]);
  });
});

describe("stored renter category parsing", () => {
  test("accepts the union case-insensitively, rejects foreign values", () => {
    assert.equal(parseRenterCategory("TOURIST"), "TOURIST");
    assert.equal(parseRenterCategory("resident"), "RESIDENT");
    assert.equal(parseRenterCategory(" Gcc "), "GCC");
    assert.equal(parseRenterCategory(null), null);
    assert.equal(parseRenterCategory(undefined), null);
    assert.equal(parseRenterCategory(""), null);
    assert.equal(parseRenterCategory("VISITOR"), null);
  });
});

describe("payload round-trip through a job payload", () => {
  test("read returns the typed payload, foreign shapes return null", () => {
    const p = basePayload();
    p.missing = ["customer.firstName"];
    const parsed = readCreateRentalJobPayload(JSON.parse(JSON.stringify(p)));
    assert.deepEqual(parsed, p);
    assert.equal(readCreateRentalJobPayload(null), null);
    assert.equal(readCreateRentalJobPayload({ schema: "other" }), null);
    assert.equal(readCreateRentalJobPayload({ contractId: "bare-ids" }), null);
  });
});
