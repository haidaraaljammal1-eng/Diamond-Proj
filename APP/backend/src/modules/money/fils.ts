/**
 * Exact AED money in integer fils (1 AED = 100 fils).
 *
 * Unit boundaries:
 * - Road-liability amounts, recon lines/totals, recon/road/post-close payments,
 *   unified invoices, and the finance ledger are stored as fils.
 * - Rental agreedAmount, renewal additionalAmount, maintenance cost, and
 *   manual expenses remain whole AED and convert only at those boundaries.
 * - Stripe AED minor units are fils. Never multiply a fils amount by 100 again.
 */

export const FILS_PER_AED = 100;

/** PostgreSQL INTEGER max. 21,474,836.47 AED. */
export const MAX_FILS = 2_147_483_647;

export const MAX_WHOLE_AED_CONVERTIBLE = Math.floor(MAX_FILS / FILS_PER_AED);

export class MoneyUnitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MoneyUnitError";
  }
}

export function assertFilsInteger(amount: number, label = "amount"): void {
  if (!Number.isInteger(amount) || !Number.isSafeInteger(amount)) {
    throw new MoneyUnitError(`${label} must be an integer fils value`);
  }
  if (amount > MAX_FILS || amount < -MAX_FILS) {
    throw new MoneyUnitError(`${label} exceeds the supported fils range`);
  }
}

export function assertPositiveFils(amount: number, label = "amount"): void {
  assertFilsInteger(amount, label);
  if (amount <= 0) {
    throw new MoneyUnitError(`${label} must be a positive fils amount`);
  }
}

export function assertNonNegativeFils(amount: number, label = "amount"): void {
  assertFilsInteger(amount, label);
  if (amount < 0) {
    throw new MoneyUnitError(`${label} must be a non-negative fils amount`);
  }
}

/** Whole AED → fils. Rejects fractions; never rounds. */
export function wholeAedToFils(amountAed: number, label = "amountAed"): number {
  if (!Number.isInteger(amountAed) || !Number.isSafeInteger(amountAed)) {
    throw new MoneyUnitError(`${label} must be a whole AED integer`);
  }
  if (amountAed < 0) {
    throw new MoneyUnitError(`${label} must be non-negative`);
  }
  if (amountAed > MAX_WHOLE_AED_CONVERTIBLE) {
    throw new MoneyUnitError(`${label} overflows fils storage`);
  }
  return amountAed * FILS_PER_AED;
}

export function addFils(left: number, right: number, label = "sum"): number {
  assertFilsInteger(left, label);
  assertFilsInteger(right, label);
  const sum = left + right;
  assertFilsInteger(sum, label);
  return sum;
}

export function sumFils(values: ReadonlyArray<number>, label = "sum"): number {
  return values.reduce((total, value) => addFils(total, value, label), 0);
}

/**
 * Parse a decimal AED string into fils without floating-point arithmetic.
 * Accepts "12", "12.5", "12.50". Rejects more than 2 decimal places.
 */
export function parseAedDecimalToFils(raw: string): number | null {
  const trimmed = raw.trim().replace(/,/g, "");
  const match = /^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec(trimmed);
  if (!match) return null;
  const negative = Boolean(match[1]);
  const whole = Number(match[2]);
  const fracRaw = match[3] ?? "";
  const frac = fracRaw.length === 0 ? 0 : fracRaw.length === 1 ? Number(fracRaw) * 10 : Number(fracRaw);
  if (!Number.isSafeInteger(whole) || whole > MAX_WHOLE_AED_CONVERTIBLE) return null;
  const fils = whole * FILS_PER_AED + frac;
  if (fils > MAX_FILS) return null;
  return negative ? -fils : fils;
}

/**
 * Convert a numeric AED value that is already exact to 2 decimals into fils.
 * Uses integer math on the decimal string form to avoid binary float drift.
 */
export function aedNumberToFilsExact(amountAed: number): number | null {
  if (!Number.isFinite(amountAed)) return null;
  return parseAedDecimalToFils(amountAed.toFixed(2) === amountAed.toString() || Number.isInteger(amountAed)
    ? String(amountAed)
    : amountAed.toFixed(2));
}

export function filsToAedDecimal(fils: number): string {
  assertFilsInteger(fils, "fils");
  const negative = fils < 0;
  const abs = Math.abs(fils);
  const whole = Math.trunc(abs / FILS_PER_AED);
  const frac = abs % FILS_PER_AED;
  return `${negative ? "-" : ""}${whole}.${frac.toString().padStart(2, "0")}`;
}

export function formatFilsAsAed(fils: number): string {
  assertFilsInteger(fils, "fils");
  const negative = fils < 0;
  const abs = Math.abs(fils);
  const whole = Math.trunc(abs / FILS_PER_AED);
  const frac = abs % FILS_PER_AED;
  const grouped = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}AED ${grouped}.${frac.toString().padStart(2, "0")}`;
}

export function formatFilsAsInvoiceAed(fils: number): string {
  assertFilsInteger(fils, "fils");
  const negative = fils < 0;
  const abs = Math.abs(fils);
  const whole = Math.trunc(abs / FILS_PER_AED);
  const frac = abs % FILS_PER_AED;
  const grouped = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}AED${grouped}.${frac.toString().padStart(2, "0")}`;
}

/** Stripe AED minor unit is fils. */
export function filsToStripeMinorUnits(amountFils: number): number {
  assertPositiveFils(amountFils, "stripeFils");
  return amountFils;
}

export function paymentStoredAmountToStripeMinorUnits(
  purpose: string,
  amount: number,
): number {
  if (purpose === "RENTAL" || purpose === "RENEWAL") {
    return wholeAedToFils(amount, "rentalPaymentAed");
  }
  return filsToStripeMinorUnits(amount);
}

export function paymentStoredAmountToLedgerFils(purpose: string, amount: number): number {
  if (purpose === "RENTAL" || purpose === "RENEWAL") {
    return wholeAedToFils(amount, "rentalLedgerAed");
  }
  assertPositiveFils(amount, "roadPaymentFils");
  return amount;
}

export function wholeAedExpenseToLedgerFils(amountAed: number): number {
  const fils = wholeAedToFils(amountAed, "expenseAed");
  if (fils <= 0) {
    throw new MoneyUnitError("expenseAed must be positive");
  }
  return fils;
}

/**
 * Normalize an ingested road amount already expressed in fils.
 * `null` means unavailable. `0` is valid official history.
 */
export function normalizeRoadAmountFils(amount: number | null | undefined): number | null {
  if (amount == null) return null;
  if (!Number.isInteger(amount) || !Number.isFinite(amount) || amount < 0) return null;
  if (amount > MAX_FILS) return null;
  return amount;
}

export function isPositiveFilsAmount(amount: number | null | undefined): boolean {
  return amount != null && Number.isInteger(amount) && amount > 0;
}
