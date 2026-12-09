export const PORTAL_JOB_STALE_MS = 5 * 60_000;
export const PORTAL_ACCOUNT_LEASE_TTL_MS = 5 * 60_000;
export const PORTAL_JOB_DEFAULT_MAX_ATTEMPTS = 5;

/** Exponential backoff for retried portal jobs (attempt is post-failure count). */
export function portalJobBackoffMs(attempt: number): number {
  const base = 30_000;
  const cap = 15 * 60_000;
  return Math.min(cap, base * 2 ** Math.max(0, attempt - 1));
}