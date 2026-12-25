import { CONTRACT_CURRENCY } from "src/modules/contracts/contracts.constants";
import { contractError } from "src/modules/contracts/contracts.errors";
import {
  filsToStripeMinorUnits,
  paymentStoredAmountToStripeMinorUnits,
  wholeAedToFils,
} from "src/modules/money/fils";

/** Whole AED integers → Stripe minor units (fils). Server-side only. */
export function aedToStripeMinorUnits(amountAed: number): number {
  try {
    const fils = wholeAedToFils(amountAed);
    if (fils <= 0) throw contractError.invalidPaymentAmount();
    return fils;
  } catch {
    throw contractError.invalidPaymentAmount();
  }
}

/** Purpose-aware Stripe conversion. Road/recon/post-close amounts are already fils. */
export function storedPaymentAmountToStripeMinorUnits(purpose: string, amount: number): number {
  try {
    return paymentStoredAmountToStripeMinorUnits(purpose, amount);
  } catch {
    throw contractError.invalidPaymentAmount();
  }
}

export function filsAmountToStripeMinorUnits(amountFils: number): number {
  try {
    return filsToStripeMinorUnits(amountFils);
  } catch {
    throw contractError.invalidPaymentAmount();
  }
}

export function assertAedCurrency(currency: string): void {
  if (currency !== CONTRACT_CURRENCY) {
    throw contractError.invalidPaymentCurrency(currency);
  }
}

export function assertPositiveAedAmount(amount: number): void {
  if (!Number.isInteger(amount) || amount <= 0) {
    throw contractError.invalidPaymentAmount();
  }
}

export function assertPositiveFilsAmount(amount: number): void {
  if (!Number.isInteger(amount) || amount <= 0) {
    throw contractError.invalidPaymentAmount();
  }
}

export function assertPositiveStoredPaymentAmount(purpose: string, amount: number): void {
  if (purpose === "RENTAL" || purpose === "RENEWAL") {
    assertPositiveAedAmount(amount);
    return;
  }
  assertPositiveFilsAmount(amount);
}
