/** Exact agreement number token in list row text (no substring false positives). */
export function rowContainsExactAgreement(rowText: string, agreement: string): boolean {
  const needle = agreement.trim();
  if (!needle) return false;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|\\s)${escaped}(?:\\s|$)`).test(rowText.replace(/\s+/g, " ").trim());
}