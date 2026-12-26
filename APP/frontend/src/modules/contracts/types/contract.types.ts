import type { DamageMark } from "@/modules/public-rental/types/official-contract.types";
import type { FinalReconciliationDetailDto } from "./reconciliation.types";

export type ContractStatus =
  | "AWAITING"
  | "FORM"
  | "SIGNED"
  | "PAID"
  | "ACTIVE"
  | "RETOUT"
  | "REVIEW"
  | "CLOSED";

export type ContractStatusFilter = "all" | ContractStatus;

export type ContractPriceType = "HOURLY" | "DAILY" | "WEEKLY" | "MONTHLY" | "CUSTOM";

export type ContractDurationUnit = "HOUR" | "DAY" | "WEEK" | "MONTH";

export type ContractLinkType = "RENTAL" | "RETURN" | "RENEWAL" | "RECONCILIATION";

export type ContractPaymentMethod = "BANK_TRANSFER" | "CARD" | "CASH" | "MANUAL";

export type ContractPaymentStatus =
  | "PENDING"
  | "PROCESSING"
  | "CONFIRMED"
  | "FAILED"
  | "CANCELLED";

export type ReconciliationLineType =
  | "DAMAGE"
  | "FUEL"
  | "LATE"
  | "SALIK"
  | "SALIK_PARKING"
  | "VIOLATION"
  | "OTHER";

export type CarOutAngle = "FRONT" | "REAR" | "LEFT" | "RIGHT" | "OTHER";

export type FuelLevel = "F" | "7/8" | "3/4" | "5/8" | "1/2" | "3/8" | "1/4" | "1/8" | "E";

export type ContractSortKey =
  | "newest"
  | "oldest"
  | "amountDesc"
  | "amountAsc"
  | "startAt"
  | "number";

export interface ContractCompanyRefDto {
  id: number;
  code: string;
  displayName: string;
  accentColor: string;
}

export interface ContractListItemDto {
  id: string;
  contractNumber: string;
  status: ContractStatus;
  vehicleId: number;
  vehicleName: string;
  plateNumber: string | null;
  customerId: number | null;
  customerName: string | null;
  priceType: ContractPriceType;
  rentalDays: number;
  durationValue: number;
  durationUnit: ContractDurationUnit;
  agreedAmount: number;
  currency: string;
  startAt: string | null;
  endAt: string | null;
  createdAt: string;
  hasSalikGpsSignal: boolean;
  actions: { canCarOut: boolean; canCarIn: boolean; canReconcile: boolean };
  carOutStatus: "NOT_STARTED" | "DRAFT" | "READY" | "COMPLETED";
  company: ContractCompanyRefDto;
}

export interface ContractActionsDto {
  canGenerateRentalLink: boolean;
  canConfirmPayment: boolean;
  canCarOut: boolean;
  canGenerateReturnLink: boolean;
  canCarIn: boolean;
  canReconcile: boolean;
  canClose: boolean;
  canRenew: boolean;
  canRegisterDeferredRoadCharge: boolean;
}

export interface ContractVehicleRefDto {
  id: number;
  displayName: string;
  plateNumber: string | null;
  operationalStatus: string;
}

export interface ContractCustomerRefDto {
  id: number;
  name: string;
  mobile: string | null;
  email: string | null;
}

export type SavedCardAuthorizationState =
  | "not_required"
  | "pending"
  | "complete"
  | "incomplete";

export interface ContractPaymentDto {
  id: string;
  amount: number;
  currency: string;
  method: ContractPaymentMethod;
  status: ContractPaymentStatus;
  confirmedAt: string | null;
  savedCardAuthorizationState?: SavedCardAuthorizationState;
}

export interface ContractInspectionPhotoDto {
  id: string;
  attachmentId: string;
  angle: CarOutAngle;
  url: string;
}

export interface ContractCarOutDto {
  id: string;
  occurredAt: string;
  mileageOut: number;
  fuelOut: string;
  notes: string | null;
  damageOut: DamageMark[];
  vehicleId: number;
  hirerSignatureAttachmentId: string | null;
  photos: ContractInspectionPhotoDto[];
}

export interface CarOutEvidencePhotoDto {
  id: string;
  contractId: string;
  vehicleId: number;
  stage: "OUT";
  attachmentId: string;
  angle: CarOutAngle;
  url: string;
  uploadedAt: string;
  uploadedByUserId: number | null;
  checksum: string | null;
}

export interface ContractCarOutHandoverDto {
  status: "NOT_STARTED" | "DRAFT" | "READY" | "COMPLETED";
  mileageOut: number | null;
  fuelOut: string | null;
  damageOut: DamageMark[];
  notes: string | null;
  photoEvidence: {
    required: number;
    completed: number;
    missing: CarOutAngle[];
    complete: boolean;
    ready: boolean;
    photos: CarOutEvidencePhotoDto[];
  };
  signature: { present: boolean; attachmentId: string | null; url: string | null };
  actualHandoverAt: string | null;
  actions: {
    canEdit: boolean;
    canUploadPhotos: boolean;
    canDeletePhotos: boolean;
    canSign: boolean;
    canSaveDraft: boolean;
    canComplete: boolean;
  };
}

/** One staged Car-In evidence photo. Same shape as OUT, stage `IN`. */
export interface CarInEvidencePhotoDto {
  id: string;
  contractId: string;
  vehicleId: number | null;
  stage: "IN";
  attachmentId: string;
  angle: CarOutAngle;
  url: string;
  uploadedAt: string;
  uploadedByUserId: number | null;
  checksum: string | null;
}

/**
 * Staged Car-In work state, mirroring `ContractCarOutHandoverDto`.
 * Unlike OUT, `actions.canComplete` never becomes true without the IN signature.
 */
export interface ContractCarInHandoverDto {
  status: "NOT_STARTED" | "DRAFT" | "READY" | "COMPLETED";
  mileageIn: number | null;
  fuelIn: string | null;
  damageIn: DamageMark[];
  notes: string | null;
  photoEvidence: {
    required: number;
    completed: number;
    missing: CarOutAngle[];
    complete: boolean;
    ready: boolean;
    photos: CarInEvidencePhotoDto[];
  };
  signature: { present: boolean; attachmentId: string | null; url: string | null };
  actualReturnAt: string | null;
  actions: {
    canEdit: boolean;
    canUploadPhotos: boolean;
    canDeletePhotos: boolean;
    canSign: boolean;
    canSaveDraft: boolean;
    canComplete: boolean;
  };
}

export interface ContractCarInDto {
  id: string;
  occurredAt: string;
  mileageIn: number;
  fuelIn: string;
  notes: string | null;
  photos: ContractInspectionPhotoDto[];
}

export interface ContractReconciliationLineDto {
  id: string;
  type: ReconciliationLineType;
  description: string;
  amount: number;
  externalReference: string | null;
  sourceDomain: string | null;
}

export interface ContractReconciliationDto {
  id: string;
  chargesTotal: number;
  finalAmount: number;
  approvedAt: string | null;
  finalizedAt?: string | null;
  finalizedByUserId?: number | null;
  settledAt?: string | null;
  settled?: boolean;
  lines: ContractReconciliationLineDto[];
}

export interface ContractRenewalDto {
  id: string;
  additionalDays: number;
  additionalDurationValue?: number;
  additionalDurationUnit?: "HOUR" | "DAY";
  additionalAmount: number;
  previousEndAt: string;
  newEndAt: string;
  createdAt: string;
  approvedAt: string | null;
  appliedAt?: string | null;
  settledPaymentId?: string | null;
  collectionState:
    | "PENDING"
    | "AWAITING_PAYMENT"
    | "OFFICE_UNPAID"
    | "PAID"
    | "COMPLETED_NO_CHARGE";
  extensionApplied: boolean;
  collectable: boolean;
  awaitingPayment?: boolean;
  paymentMethod?: "BANK_TRANSFER" | "CARD" | "CASH" | "MANUAL" | null;
  paymentStatus?: "PENDING" | "PROCESSING" | "CONFIRMED" | "FAILED" | "CANCELLED" | null;
}

export interface ContractRoadLiabilitySignalsDto {
  hasSalikGpsSignal: boolean;
  salikGpsSignalCount: number;
  unconfirmedSalikGpsSignalCount: number;
  latestSalikGpsSignalAt: string | null;
}

export interface ContractPostCloseReceivableItemDto {
  id: string;
  amount: number;
  currency: string;
  status: "OPEN" | "SETTLED" | "VOID";
  settledAt?: string | null;
  roadLiabilityType: "RTA_VIOLATION" | "SALIK_TOLL" | "SALIK_VIOLATION" | "SALIK_PARKING";
  createdAt: string;
}

export interface ContractPostCloseReceivablesSummaryDto {
  count: number;
  openAmount: number;
  items: ContractPostCloseReceivableItemDto[];
}

export interface ContractDeferredReconciliationChargeDto {
  id: string;
  type: "RTA_VIOLATION" | "SALIK_TOLL" | "SALIK_VIOLATION" | "SALIK_PARKING";
  referenceNumber: string;
  amount: number;
  currency: string;
  createdAt: string;
  attachedToReconciliation: boolean;
}

export interface ContractDetailDto {
  id: string;
  contractNumber: string;
  status: ContractStatus;
  vehicleId: number;
  customerId: number | null;
  createdByUserId: number;
  assignedEmployeeUserId: number | null;
  priceType: ContractPriceType;
  rentalDays: number;
  durationValue: number;
  durationUnit: ContractDurationUnit;
  agreedAmount: number;
  currency: string;
  collectionMode: RentalCollectionMode | null;
  startAt: string | null;
  endAt: string | null;
  termsVersion: string;
  snapshot: unknown;
  activatedAt: string | null;
  closedAt: string | null;
  renterDataEditedAt: string | null;
  createdAt: string;
  updatedAt: string;
  company: ContractCompanyRefDto;
  vehicle: ContractVehicleRefDto;
  customer: ContractCustomerRefDto | null;
  payment: ContractPaymentDto | null;
  carOutHandover: ContractCarOutHandoverDto;
  carInHandover: ContractCarInHandoverDto;
  carOut: ContractCarOutDto | null;
  carIn: ContractCarInDto | null;
  reconciliation: ContractReconciliationDto | null;
  finalReconciliation?: FinalReconciliationDetailDto | null;
  renewals: ContractRenewalDto[];
  actions: ContractActionsDto;
  roadLiabilitySignals: ContractRoadLiabilitySignalsDto;
  postCloseReceivables: ContractPostCloseReceivablesSummaryDto;
  deferredReconciliationCharges: ContractDeferredReconciliationChargeDto[];
  roadLiabilityFinance?: ContractRoadLiabilityFinanceDto;
}

export interface ContractRoadLiabilityFinanceDto {
  outstandingTollAmount: number;
  outstandingParkingAmount: number;
  outstandingViolationAmount: number;
  outstandingTotal: number;
  items: Array<{
    id: string;
    type: "RTA_VIOLATION" | "SALIK_TOLL" | "SALIK_VIOLATION" | "SALIK_PARKING";
    occurredAt: string;
    officialAmount: number | null;
    customerChargeAmount: number | null;
    collectionStatus: string;
    destination: "RECONCILIATION" | "POST_CLOSE_RECEIVABLE" | "DIRECT_COLLECTION" | null;
    postClose: boolean;
    settled: boolean;
  }>;
}

export type RentalCollectionMode = "ELECTRONIC" | "CASH";

export interface CreateContractOfferPayload {
  vehicleId: number;
  priceType: ContractPriceType;
  rentalDays?: number;
  durationValue?: number;
  durationUnit?: ContractDurationUnit;
  agreedAmount: number;
  collectionMode: RentalCollectionMode;
  startAt?: string;
  endAt?: string;
  customerId?: number;
}

export interface ConfirmContractPaymentPayload {
  amount?: number;
  method: ContractPaymentMethod;
  externalReference?: string;
}

export interface CarInDraftPatch {
  mileageIn?: number;
  fuelIn?: FuelLevel;
  damageIn?: DamageMark[];
  notes?: string | null;
}

export interface CarOutDraftPatch {
  mileageOut?: number;
  fuelOut?: FuelLevel;
  damageOut?: DamageMark[];
  notes?: string | null;
  hirerSignatureAttachmentId?: string | null;
}

/** Official-contract paper side of a custody event (damage marks + hirer signature PNG). */
export interface CustodyPaperInput {
  damage?: DamageMark[];
  hirerSignatureAttachmentId?: string;
}

export interface ReconciliationLineInput {
  type: ReconciliationLineType;
  description: string;
  amount: number;
  externalReference?: string | null;
}

export interface ReconcilePayload {
  lines: ReconciliationLineInput[];
}

export interface RenewPayload {
  additionalDays?: number;
  additionalDurationValue?: number;
  additionalDurationUnit?: "HOUR" | "DAY";
  additionalAmount: number;
}

export interface ContractLinkIssuedDto {
  contractId: string;
  contractNumber: string;
  link: {
    token: string;
    expiresAt: string;
    type: ContractLinkType;
  };
}

/** Runtime-only issued link. Never persist the raw token. */
export interface IssuedContractLinkView {
  contractId: string;
  contractNumber: string;
  type: ContractLinkType;
  url: string;
  expiresAt: string;
  collectionMode?: RentalCollectionMode | null;
}

export interface ContractFiltersState {
  status: ContractStatusFilter;
  search: string;
  from: string;
  to: string;
  companyId: number | null;
  sort: ContractSortKey;
}

export interface ContractsListQuery extends Partial<ContractFiltersState> {
  page?: number;
  pageSize?: number;
  vehicleId?: number;
  customerId?: number;
}
