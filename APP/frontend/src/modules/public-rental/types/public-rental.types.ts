import type { ContractDurationUnit } from "@/modules/contracts/types/contract.types";

export type PublicRentalFlowStep =
  | "LICENSE_VERIFICATION"
  | "CONTRACT"
  | "PAYMENT"
  | "READY_FOR_HANDOVER";

export type DrivingLicenseVerificationStatus =
  | "PENDING"
  | "VALID"
  | "EXPIRED"
  | "UNREADABLE"
  | "REVIEW_REQUIRED"
  | "PROVIDER_UNAVAILABLE";

export type DrivingLicenseExtractionStatus =
  | "PROCESSING"
  | "READY"
  | "PARTIAL"
  | "FAILED"
  | "PROVIDER_UNAVAILABLE";

export type DrivingLicenseEngineDocumentStatus = "ACCEPT" | "REVIEW_REQUIRED" | "REJECT";

export interface PublicDrivingLicenseExtractionField {
  value: string | null;
  ocrStatus?: string | null;
  confidence?: number | null;
  cropStatus?: string | null;
  ocrEligible?: boolean | null;
  engine?: string | null;
}

export interface PublicDrivingLicenseExtractionFields {
  licenseNumber: PublicDrivingLicenseExtractionField;
  holderNameEn: PublicDrivingLicenseExtractionField;
  nationality: PublicDrivingLicenseExtractionField;
  dateOfBirth: PublicDrivingLicenseExtractionField;
  issueDate: PublicDrivingLicenseExtractionField;
  expiryDate: PublicDrivingLicenseExtractionField;
  placeOfIssue: PublicDrivingLicenseExtractionField;
}

export interface PublicDrivingLicenseExtraction {
  status: DrivingLicenseExtractionStatus;
  engineDocumentStatus: DrivingLicenseEngineDocumentStatus | null;
  fields: PublicDrivingLicenseExtractionFields;
}

/** Provider-neutral identity states from the backend. No OCR vendor appears here. */
export type IdentityLicenseStatus =
  | "LICENSE_REQUIRED"
  | "LICENSE_PROCESSING"
  | "LICENSE_VALID"
  | "LICENSE_INVALID";

export type PublicPassportStatus =
  | "REQUIRED"
  | "PROCESSING"
  | "READY"
  | "NOT_RECOGNIZED"
  | "FAILED"
  | "PROVIDER_UNAVAILABLE";

export interface PublicPassportFields {
  fullName: string | null;
  passportNumber: string | null;
  nationality: string | null;
  dateOfBirth: string | null;
  sex: string | null;
  passportIssueDate: string | null;
  passportExpiryDate: string | null;
  issuingCountry: string | null;
}

export interface PublicIdentityStatus {
  licenseStatus: IdentityLicenseStatus;
  passport: {
    status: PublicPassportStatus;
    fields: PublicPassportFields | null;
    previewAvailable: boolean;
    activeDocumentId: string | null;
  };
  identityReady: boolean;
}

/** Normalized contract identity draft (future Official Contract Review input). */
export interface PublicIdentityDraft extends PublicPassportFields {
  driverLicenseNumber: string | null;
  driverLicenseExpiryDate: string | null;
  licenseStatus: IdentityLicenseStatus;
  passportStatus:
    | "PASSPORT_REQUIRED"
    | "PASSPORT_PROCESSING"
    | "PASSPORT_READY"
    | "PASSPORT_FAILED";
  identityReady: boolean;
  updatedAt: string | null;
}

/** Local request lifecycle for a document capture (memory only). */
export type DocumentCapturePhase = "idle" | "uploading" | "processing";

export type ContractStatus =
  | "AWAITING"
  | "FORM"
  | "SIGNED"
  | "PAID"
  | "ACTIVE"
  | "RETOUT"
  | "REVIEW"
  | "CLOSED";

export type ContractPaymentStatus =
  | "PENDING"
  | "PROCESSING"
  | "CONFIRMED"
  | "FAILED"
  | "CANCELLED";

export type ContractPaymentMethod = "BANK_TRANSFER" | "CARD" | "MANUAL";

export interface PublicOperatingCompanyDto {
  code: string;
  displayName: string;
  legalNameAr: string;
  legalNameEn: string;
}

/** Diamond-owned OTP UI status from backend — not official TARS status names. */
export type TarsOtpUiStatus =
  | "NOT_REQUIRED"
  | "NOT_STARTED"
  | "CODE_SENT"
  | "VERIFIED"
  | "FAILED"
  | "EXPIRED"
  | "RATE_LIMITED"
  | "UNAVAILABLE";

/** Frontend-only pending states layered on top of backend status. */
export type TarsOtpClientPhase = "REQUESTING" | "VERIFYING" | null;

export interface TarsOtpPublicState {
  providerConfigured: boolean;
  required: boolean;
  status: TarsOtpUiStatus;
  maskedDestination: string | null;
  resendAvailableAt: string | null;
  expiresAt: string | null;
  otpLength: number | null;
  attemptsRemaining: number | null;
}

export type RentalCollectionMode = "ELECTRONIC" | "CASH";

export interface PublicRentalContext {
  office: { displayName: string; company: PublicOperatingCompanyDto };
  flow: { step: PublicRentalFlowStep };
  collection: { mode: RentalCollectionMode | null };
  contract: {
    contractNumber: string;
    status: ContractStatus;
    termsVersion: string;
  };
  vehicle: {
    displayName: string;
    vehicleType: string | null;
    plateNumber: string | null;
    modelYear: number | null;
    color: string | null;
    vin: string | null;
  };
  rental: {
    rentalDays: number;
    durationValue: number;
    durationUnit: ContractDurationUnit;
    agreedAmount: number;
    currency: string;
    startAt: string | null;
    endAt: string | null;
    actualPickupAt: string | null;
    actualReturnAt: string | null;
  };
  customer: {
    name: string;
    mobile: string | null;
    email: string | null;
    nationality: string | null;
    identityNumber: string | null;
    passportNumber: string | null;
    address: string | null;
    drivingLicenseNumber: string | null;
    drivingLicenseExpiry: string | null;
    dateOfBirth?: string | null;
    drivingLicenseIssueDate?: string | null;
    drivingLicensePlaceOfIssue?: string | null;
    gender?: string | null;
    passportIssueDate?: string | null;
    passportExpiryDate?: string | null;
    passportIssuingCountry?: string | null;
    city?: string | null;
    region?: string | null;
    country?: string | null;
    renterCategory?: string | null;
  } | null;
  drivingLicenseExtraction: PublicDrivingLicenseExtraction | null;
  licenseVerification: {
    status: DrivingLicenseVerificationStatus;
    licenseNumber: string | null;
    licenseNumberMasked: string | null;
    expiryDate: string | null;
    confidence: number | null;
    unreadableReason: "BAD_FRAME" | "OCR" | null;
    activeDocumentId: string | null;
  };
  identity: PublicIdentityStatus;
  payment: {
    status: ContractPaymentStatus | null;
    method: ContractPaymentMethod | null;
    amount: number | null;
    currency: string;
    providerAvailable: boolean;
    devSimulationAvailable: boolean;
    requiresCardSetupBeforeSigning: boolean;
    cardLast4: string | null;
    cardBrand?: string | null;
    cardReady: boolean;
    futureUseConsentAvailable: boolean;
    futureUseConsent: {
      version: string;
      locale: "en" | "ar";
      text: string;
      scope: string;
    } | null;
    checkoutRecoverable: boolean;
  };
  tarsOtp: TarsOtpPublicState;
}

export interface PublicPaymentContext {
  office: { displayName: string; company: PublicOperatingCompanyDto };
  contractNumber: string;
  vehicle: { displayName: string; plateNumber: string | null };
  rentalDays: number;
  durationValue: number;
  durationUnit: ContractDurationUnit;
  agreedAmount: number;
  currency: string;
  payment: {
    status: ContractPaymentStatus | null;
    method: ContractPaymentMethod | null;
  };
  providerAvailable: boolean;
  cardLast4: string | null;
  cardBrand: string | null;
}

/** `POST /contracts/rental/:token/card-link` — free Stripe-hosted setup session result. */
export interface PublicCardSetup {
  checkoutUrl: string;
  providerAvailable: boolean;
}

export interface PublicCardSetupReturn {
  status: "PROCESSING" | "CONFIRMED" | "FAILED" | "CANCELLED" | "EXPIRED" | "UNKNOWN";
  cardLast4: string | null;
  cardBrand: string | null;
  providerAvailable: boolean;
}

export interface PublicPaymentAttempt {
  payment: {
    status: ContractPaymentStatus;
    amount: number;
    currency: string;
    method: ContractPaymentMethod;
  };
  checkoutUrl?: string | null;
  statusToken: string | null;
  providerAvailable: boolean;
}

export interface PublicPaymentStatus {
  status: ContractPaymentStatus;
  contractStatus: ContractStatus | null;
  purpose?: string;
  checkoutUrl?: string | null;
}

export interface PublicRentalFormPayload {
  name: string;
  mobile: string;
  email?: string;
  nationality: string;
  identityNumber?: string;
  passportNumber?: string;
  address?: string;
  gender?: string;
  city?: string;
  region?: string;
  country?: string;
  dateOfBirth?: string;
  drivingLicenseIssueDate?: string;
  drivingLicensePlaceOfIssue?: string;
  licenseDocumentId?: string;
  passportDocumentId?: string;
  drivingLicenseNumber?: string;
  drivingLicenseExpiryDate?: string;
  licenseHolderNameEn?: string;
  licenseNationality?: string;
  licenseDateOfBirth?: string;
  passportFullName?: string;
  passportNationality?: string;
  passportDateOfBirth?: string;
  passportSex?: string;
  passportIssueDate?: string;
  passportExpiryDate?: string;
  passportIssuingCountry?: string;
}

export type PublicRentalUiStage =
  | "license"
  | "contract"
  | "payment"
  | "handover";
