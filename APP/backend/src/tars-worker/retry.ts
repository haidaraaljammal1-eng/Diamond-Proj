const RETRYABLE = new Set(["PORTAL_BUSY", "NETWORK_ERROR", "STALE_LOCK", "EGRESS_TRANSIENT"]);
const TERMINAL = new Set([
  "SELECTOR_NOT_CONFIGURED",
  "PORTAL_UI_CHANGED",
  "TARS_DRY_RUN",
  "EGRESS_BLOCKED",
  "PORTAL_LOGIN_OTP_TIMEOUT",
  "UNKNOWN_OUTCOME",
]);

export type JobFailureClass = "retry" | "terminal";

export function classifyPortalJobError(errorCode: string): JobFailureClass {
  const code = errorCode.trim().toUpperCase();
  if (TERMINAL.has(code)) return "terminal";
  if (RETRYABLE.has(code)) return "retry";
  if (code.includes("NETWORK") || code.includes("TIMEOUT")) return "retry";
  return "terminal";
}