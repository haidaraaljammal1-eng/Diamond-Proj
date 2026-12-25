import { formatFilsAsAed, formatSignedFilsAsAed } from "../../../shared/utils/fils-money.ts";

/** Whole-AED expense display. Ledger/KPI/receivable amounts are fils. */
export function formatFinanceAed(value: number): string {
  return `AED ${Math.round(value).toLocaleString("en-US")}`;
}

export function formatFinanceFils(value: number): string {
  return formatFilsAsAed(value);
}

export function formatSignedFinanceAed(
  value: number,
  direction: "COLLECTION" | "EXPENSE" | "EXPENSE_REVERSAL",
): string {
  const prefix =
    direction === "EXPENSE" ? "- " : direction === "EXPENSE_REVERSAL" ? "+ " : "+ ";
  return `${prefix}${formatFinanceAed(value)}`;
}

export function formatSignedFinanceFils(
  value: number,
  direction: "COLLECTION" | "EXPENSE" | "EXPENSE_REVERSAL",
): string {
  return formatSignedFilsAsAed(value, direction);
}

/** Operational Ledger amount: voided Manual Expense is unsigned and struck through in CSS. */
export function formatOperationalLedgerAmount(
  amount: number,
  entry: {
    kind: string;
    direction: "COLLECTION" | "EXPENSE" | "EXPENSE_REVERSAL";
    manualExpenseStatus?: "ACTIVE" | "VOID" | null;
  },
): string {
  if (entry.kind === "MANUAL_EXPENSE" && entry.manualExpenseStatus === "VOID") {
    return formatFinanceFils(amount);
  }
  return formatSignedFinanceFils(amount, entry.direction);
}
