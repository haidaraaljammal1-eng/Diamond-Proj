import { formatFilsAsAed } from "../../../shared/utils/fils-money.ts";
import type { RoadLiabilityListItemDto } from "../types/road-liabilities.types.ts";

export type AmountDisplay =
  | { kind: "awaiting" }
  | { kind: "amount"; formatted: string };

/**
 * GPS predictions with a null amount must never render as AED 0.
 * Confirmed amounts always come from the backend value — never inferred.
 */
export function formatLiabilityAmount(
  item: Pick<RoadLiabilityListItemDto, "amount" | "customerCharge">,
): AmountDisplay {
  const customer = item.customerCharge?.customerChargeAmount;
  if (customer != null) return { kind: "amount", formatted: formatFilsAsAed(customer) };
  if (item.amount == null) return { kind: "awaiting" };
  return { kind: "amount", formatted: formatFilsAsAed(item.amount) };
}

export function formatConfirmedOpenAmount(amount: number): string {
  return formatFilsAsAed(amount);
}

export function toValidOccurredDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
}

export const DUBAI_TIME_ZONE = "Asia/Dubai";

export function formatDubaiDateTime(
  value: Date,
  locale: string,
  options: Intl.DateTimeFormatOptions,
): string {
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: DUBAI_TIME_ZONE }).format(value);
}

export function officialAmountFils(
  item: Pick<RoadLiabilityListItemDto, "amount">,
): number | null {
  return item.amount;
}

export function customerAmountFils(
  item: Pick<RoadLiabilityListItemDto, "amount" | "customerCharge">,
): number | null {
  return item.customerCharge?.customerChargeAmount ?? item.amount;
}
