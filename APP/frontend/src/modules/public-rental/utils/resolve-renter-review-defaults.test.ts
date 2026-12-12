import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PublicRentalContext } from "../types/public-rental.types.ts";
import { resolveRenterReviewDefaults } from "./resolve-renter-review-defaults.ts";

function baseContext(overrides: Partial<PublicRentalContext> = {}): PublicRentalContext {
  return {
    flow: { step: "LICENSE_VERIFICATION" },
    contract: { status: "AWAITING", contractNumber: "C-1", termsVersion: "v1" },
    licenseVerification: {
      status: "VALID",
      licenseNumber: "5128524",
      licenseNumberMasked: null,
      expiryDate: "2028-01-30",
      confidence: 0.9,
      unreadableReason: null,
      activeDocumentId: "00000000-0000-4000-8000-000000000001",
    },
    identity: {
      identityReady: true,
      licenseStatus: "LICENSE_VALID",
      passport: {
        status: "READY",
        previewAvailable: true,
        activeDocumentId: "00000000-0000-4000-8000-000000000002",
        fields: {
          passportNumber: "ZC3EJ7T2H",
          fullName: "OCR PASSPORT NAME",
          nationality: "OCR NAT",
          dateOfBirth: null,
          sex: null,
          passportIssueDate: null,
          passportExpiryDate: null,
          issuingCountry: null,
        },
      },
    },
    customer: {
      name: "Khaled Mohammad",
      mobile: "0501234567",
      email: null,
      nationality: "Syrian",
      address: "Dubai - Al Quoz",
      identityNumber: null,
      passportNumber: null,
      drivingLicenseNumber: null,
      drivingLicenseExpiry: null,
      dateOfBirth: null,
      drivingLicenseIssueDate: null,
      drivingLicensePlaceOfIssue: null,
    },
    drivingLicenseExtraction: null,
    ...overrides,
  } as PublicRentalContext;
}

describe("resolveRenterReviewDefaults", () => {
  it("prefills OCR trio and renter personal fields from distinct sources", () => {
    const values = resolveRenterReviewDefaults(baseContext());
    assert.equal(values.passportNumber, "ZC3EJ7T2H");
    assert.equal(values.drivingLicenseNumber, "5128524");
    assert.equal(values.drivingLicenseExpiryDate, "2028-01-30");
    assert.equal(values.name, "Khaled Mohammad");
    assert.equal(values.mobile, "0501234567");
    assert.equal(values.nationality, "Syrian");
    assert.equal(values.address, "Dubai - Al Quoz");
  });

  it("does not use passport OCR for review name or nationality", () => {
    const values = resolveRenterReviewDefaults(
      baseContext({
        customer: {
          name: "Renter Name",
          mobile: "050",
          email: null,
          nationality: "Renter Nat",
          address: "",
          identityNumber: null,
          passportNumber: null,
          drivingLicenseNumber: null,
          drivingLicenseExpiry: null,
          dateOfBirth: null,
          drivingLicenseIssueDate: null,
          drivingLicensePlaceOfIssue: null,
        },
      }),
    );
    assert.equal(values.name, "Renter Name");
    assert.equal(values.nationality, "Renter Nat");
    assert.notEqual(values.name, "OCR PASSPORT NAME");
    assert.notEqual(values.nationality, "OCR NAT");
  });

  it("prefills the TARS fields from OCR with the customer row as fallback", () => {
    const values = resolveRenterReviewDefaults(
      baseContext({
        identity: {
          identityReady: true,
          licenseStatus: "LICENSE_VALID",
          passport: {
            status: "READY",
            previewAvailable: true,
            activeDocumentId: "00000000-0000-4000-8000-000000000002",
            fields: {
              passportNumber: "ZC3EJ7T2H",
              fullName: "OCR PASSPORT NAME",
              nationality: "SYR",
              dateOfBirth: "1990-01-15",
              sex: "M",
              passportIssueDate: "2020-03-01",
              passportExpiryDate: "2030-03-01",
              issuingCountry: "SYR",
            },
          },
        },
        drivingLicenseExtraction: {
          status: "READY",
          engineDocumentStatus: "ACCEPT",
          fields: {
            licenseNumber: { value: "5128524" },
            holderNameEn: { value: null },
            nationality: { value: "Syrian" },
            dateOfBirth: { value: null },
            issueDate: { value: "2019-05-01" },
            expiryDate: { value: "2028-01-30" },
            placeOfIssue: { value: "Dubai" },
          },
        },
      }),
    );
    assert.equal(values.gender, "MALE");
    assert.equal(values.dateOfBirth, "1990-01-15");
    // Free-text nationality maps onto the portal country list.
    assert.equal(values.country, "Syria");
    assert.equal(values.passportIssuingCountry, "Syria");
    assert.equal(values.passportIssueDate, "2020-03-01");
    assert.equal(values.passportExpiryDate, "2030-03-01");
    assert.equal(values.drivingLicenseIssueDate, "2019-05-01");
    assert.equal(values.drivingLicensePlaceOfIssue, "Dubai");
  });

  it("falls back to stored customer values when OCR has nothing", () => {
    const values = resolveRenterReviewDefaults(
      baseContext({
        customer: {
          name: "Khaled Mohammad",
          mobile: "0501234567",
          email: null,
          nationality: "Syrian",
          address: "Dubai - Al Quoz",
          identityNumber: "784-1990-1234567-1",
          passportNumber: null,
          drivingLicenseNumber: null,
          drivingLicenseExpiry: null,
          dateOfBirth: "1990-01-15",
          drivingLicenseIssueDate: "2019-05-01",
          drivingLicensePlaceOfIssue: "Dubai",
          gender: "FEMALE",
          passportIssueDate: "2020-03-01",
          passportExpiryDate: "2030-03-01",
          passportIssuingCountry: "Syria",
          city: "Dubai",
          region: "Dubai",
          country: "Syria",
          renterCategory: "RESIDENT",
        },
      }),
    );
    assert.equal(values.gender, "FEMALE");
    assert.equal(values.identityNumber, "784-1990-1234567-1");
    assert.equal(values.city, "Dubai");
    assert.equal(values.region, "Dubai");
    assert.equal(values.country, "Syria");
    assert.equal(values.passportIssuingCountry, "Syria");
    assert.equal(values.passportIssueDate, "2020-03-01");
    assert.equal(values.passportExpiryDate, "2030-03-01");
  });
});
