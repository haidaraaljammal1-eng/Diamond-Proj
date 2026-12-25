/** Display integer fils as AED with exactly 2 decimal places. No rounding. */
export function formatFilsAsAed(fils: number): string {
  const truncated = Math.trunc(fils);
  const negative = truncated < 0;
  const abs = Math.abs(truncated);
  const whole = Math.trunc(abs / 100);
  const frac = abs % 100;
  return `AED ${negative ? "-" : ""}${whole.toLocaleString("en-US")}.${String(frac).padStart(2, "0")}`;
}

export function formatSignedFilsAsAed(
  fils: number,
  direction: "COLLECTION" | "EXPENSE" | "EXPENSE_REVERSAL",
): string {
  const prefix = direction === "EXPENSE" ? "- " : "+ ";
  return `${prefix}${formatFilsAsAed(fils)}`;
}

/** Parse staff-entered AED (whole or up to 2 decimals) into integer fils. */
export function parseAedInputToFils(raw: string): number | null {
  const trimmed = raw.trim().replace(/,/g, "");
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(trimmed);
  if (!match) return null;
  const whole = Number(match[1]);
  const fracRaw = match[2] ?? "";
  const frac = fracRaw.length === 0 ? 0 : fracRaw.length === 1 ? Number(fracRaw) * 10 : Number(fracRaw);
  if (!Number.isInteger(whole) || whole < 0) return null;
  const fils = whole * 100 + frac;
  if (!Number.isInteger(fils) || fils <= 0) return null;
  return fils;
}

export function filsToAedInput(fils: number): string {
  const truncated = Math.trunc(fils);
  const whole = Math.trunc(Math.abs(truncated) / 100);
  const frac = Math.abs(truncated) % 100;
  return `${truncated < 0 ? "-" : ""}${whole}.${String(frac).padStart(2, "0")}`;
}

/**
 * Parse staff AED input that must remain a whole dirham for APIs that still
 * accept whole AED. Rejects fractions instead of truncating them.
 */
export function parseWholeAedInput(raw: string): number | null {
  const trimmed = raw.trim().replace(/,/g, "");
  if (trimmed === "0" || trimmed === "0.0" || trimmed === "0.00") return 0;
  const fils = parseAedInputToFils(trimmed);
  if (fils == null || fils % 100 !== 0) return null;
  return fils / 100;
}
