import {
  CREATE_RENTAL_PAYLOAD_SCHEMA,
  type TarsCreateRentalPayload,
} from "src/modules/integrations/tars/tars-create-rental.payload";
export function typedPayload(
  overrides: Partial<TarsCreateRentalPayload> = {},
): TarsCreateRentalPayload {
  const payload: TarsCreateRentalPayload = {
    schema: CREATE_RENTAL_PAYLOAD_SCHEMA,
    company: { companyId: 0, companyCode: "ELITE" },
    contract: { contractId: "p8-contract", contractNumber: "P8-TEST" },
    customer: {
      firstName: "Aisha",
      lastName: "Al Mansoori",
      gender: "FEMALE",
      dateOfBirth: "1998-04-12",
      nationality: "IN",
      category: "TOURIST",
      mobile: "+971500000001",
      address: "123 Palm St",
      city: null,
      region: null,
      country: null,
      passportNumber: "P1234567",
      passportIssueDate: "2020-01-01",
      passportExpiryDate: "2030-01-01",
      passportIssuer: "IN",
      emiratesId: null,
      licenseNumber: "DL-9001",
      licenseIssueDate: "2019-05-01",
      licenseExpiryDate: "2029-05-01",
      licensePlaceOfIssue: "Mumbai",
    },
    vehicle: { plateNumber: "DUBAI A 12345", plateCode: "A" },
    agreement: {
      startAt: new Date("2026-12-12T09:00:00.000Z").toISOString(),
      endAt: new Date("2026-12-14T09:00:00.000Z").toISOString(),
    },
    fuelOutEighths: 8,
    mileageOut: 15420,
    contractPdf: { path: "/contracts/p8-contract/pdf", contractNumber: "P8-TEST" },
    employeeTarsName: null,
    missing: [],
    ...overrides,
  };
  return payload;
}
