import type {
  FinalReconciliationDetailDto,
  FullReconciliationReadDto,
  ReconciliationImagePairDto,
  ReconciliationLineDto,
  ReconciliationPreviewImage,
  ReconciliationRoadLiabilityType,
  ReconciliationSettlementSummaryDto,
  ReconciliationTotalsDto,
} from "../types/reconciliation.types";

export function isReconciliationEditable(data: FullReconciliationReadDto): boolean {
  if (data.contract.status !== "REVIEW") return false;
  const { reconciliation } = data;
  return !reconciliation.finalizedAt && !reconciliation.settled;
}

export function canCollectReconciliation(data: FullReconciliationReadDto): boolean {
  if (data.contract.status !== "REVIEW") return false;
  if (data.reconciliation.settled) return false;
  return data.settlementAmountDue > 0;
}

export function settlementAmountDue(data: FullReconciliationReadDto): number {
  return data.settlementAmountDue;
}

export function reconciliationSettlementSummary(
  data: FullReconciliationReadDto | FinalReconciliationDetailDto,
): ReconciliationSettlementSummaryDto {
  return {
    totals: data.totals,
    reconciliationChargesAmount: data.reconciliationChargesAmount,
    outstandingRenewalAmount: data.outstandingRenewalAmount,
    settlementAmountDue: data.settlementAmountDue,
  };
}

export function isReconciliationAwaitingPayment(data: FullReconciliationReadDto): boolean {
  const { reconciliation } = data;
  return Boolean(
    reconciliation.finalizedAt &&
      !reconciliation.settled &&
      data.settlementAmountDue > 0,
  );
}

export function isReconciliationPaymentPending(data: FullReconciliationReadDto): boolean {
  const status = data.collection.paymentStatus;
  return status === "PENDING" || status === "PROCESSING";
}

export function isReconciliationPaymentFailed(data: FullReconciliationReadDto): boolean {
  const status = data.collection.paymentStatus;
  return status === "FAILED" || status === "CANCELLED" || status === "EXPIRED";
}

export function damageLines(lines: ReconciliationLineDto[]): ReconciliationLineDto[] {
  return lines.filter((line) => line.type === "DAMAGE");
}

export function fuelLines(lines: ReconciliationLineDto[]): ReconciliationLineDto[] {
  return lines.filter((line) => line.type === "FUEL");
}

export function manualChargeLines(lines: ReconciliationLineDto[]): ReconciliationLineDto[] {
  return lines.filter((line) => line.type === "DAMAGE" || line.type === "FUEL");
}

export function flattenImagePairs(pairs: ReconciliationImagePairDto[]): ReconciliationPreviewImage[] {
  const images: ReconciliationPreviewImage[] = [];
  for (const pair of pairs) {
    if (pair.outPhoto) {
      images.push({
        id: pair.outPhoto.id,
        url: pair.outPhoto.url,
        angle: pair.angle,
        stage: "OUT",
      });
    }
    if (pair.inPhoto) {
      images.push({
        id: pair.inPhoto.id,
        url: pair.inPhoto.url,
        angle: pair.angle,
        stage: "IN",
      });
    }
  }
  return images;
}

/** Calendar date for reconciliation tables (LTR-safe; avoids RTL slash reordering). */
export function formatReconciliationTableDate(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "—";
  const day = String(parsed.getDate()).padStart(2, "0");
  const month = String(parsed.getMonth() + 1).padStart(2, "0");
  const year = parsed.getFullYear();
  return `${day}/${month}/${year}`;
}

export function roadLiabilityTypeKey(type: ReconciliationRoadLiabilityType): string {
  if (type === "RTA_VIOLATION") return "trafficViolation";
  if (type === "SALIK_PARKING") return "salikParking";
  if (type === "SALIK_VIOLATION") return "salikViolation";
  return "salik";
}

export function totalsEntries(
  totals: ReconciliationTotalsDto,
): Array<{ key: keyof ReconciliationTotalsDto; amount: number }> {
  const hasSplit =
    typeof totals.salikToll === "number" || typeof totals.salikParking === "number";
  const keys: Array<keyof ReconciliationTotalsDto> = hasSplit
    ? ["damages", "fuel", "late", "other", "salikToll", "salikParking", "violations"]
    : ["damages", "fuel", "late", "other", "salik", "violations"];
  return keys
    .map((key) => ({ key, amount: totals[key] ?? 0 }))
    .filter((entry) => entry.amount > 0);
}

export function custodyAngleLabelKey(angle: string): string {
  return `carOut.angle.${angle}`;
}
