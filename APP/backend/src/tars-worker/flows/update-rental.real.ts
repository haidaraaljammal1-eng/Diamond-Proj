import type { PortalSelectors } from "../selectors/types";

const PLACEHOLDER = "PLACEHOLDER_PENDING_SCREENSHOTS";

/** Fields the real edit wizard may change. Customer, vehicle and files are never rewritten here. */
const REAL_UPDATE_FIELDS = {
  expectedReturnDate: "createExpectedReturnDate",
  expectedReturnTime: "createExpectedReturnTime",
} as const;

export function planRealUpdate(
  patch: Record<string, unknown>,
  selectors: PortalSelectors,
): Array<{ key: string; selectorKey: string; value: string }> {
  const writes: Array<{ key: string; selectorKey: string; value: string }> = [];
  for (const [key, selectorKey] of Object.entries(REAL_UPDATE_FIELDS)) {
    const value = patch[key];
    if (value === null || value === undefined || value === "") continue;
    const selector = selectors[selectorKey];
    if (!selector || selector === PLACEHOLDER) throw new Error("SELECTOR_NOT_CONFIGURED");
    writes.push({ key, selectorKey, value: String(value) });
  }
  if (patch.amount != null && patch.amount !== "") throw new Error("SELECTOR_NOT_CONFIGURED");
  return writes;
}