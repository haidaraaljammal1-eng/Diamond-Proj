import { env } from "src/config/env";

function parseAllowlist(): Set<string> {
  const raw =
    process.env.TARS_PORTAL_TEST_BASE_URL_ALLOWLIST?.trim() ||
    env.TARS_PORTAL_TEST_BASE_URL_ALLOWLIST?.trim() ||
    "";
  if (!raw) return new Set();
  return new Set(
    raw
      .split(",")
      .map((part) => part.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function isAllowedTestOverride(urlString: string): boolean {
  if (process.env.NODE_ENV === "production" || env.NODE_ENV === "production") return false;
  const allowFlag =
    process.env.TARS_PORTAL_ALLOW_TEST_BASE_URL_OVERRIDE === "true" ||
    env.TARS_PORTAL_ALLOW_TEST_BASE_URL_OVERRIDE;
  if (!allowFlag) return false;
  const allowlist = parseAllowlist();
  if (allowlist.size === 0) return false;
  try {
    const host = new URL(urlString).host.toLowerCase();
    return allowlist.has(host);
  } catch {
    return false;
  }
}

export function trustedCompanyPortalUrl(companyCode: string): string | null {
  const code = companyCode.trim().toUpperCase();
  if (code === "UNIQUE") {
    const url =
      env.TARS_UNIQUE_BASE_URL?.trim() || process.env.TARS_UNIQUE_BASE_URL?.trim();
    return url ? url.replace(/\/+$/, "") : null;
  }
  if (code === "ELITE") {
    const url =
      env.TARS_ELITE_BASE_URL?.trim() || process.env.TARS_ELITE_BASE_URL?.trim();
    return url ? url.replace(/\/+$/, "") : null;
  }
  return null;
}

/** Resolves portal base URL — payload override only in non-prod with allowlist; otherwise trusted company URL. */
export function resolvePortalBaseUrl(companyCode: string, payloadBase?: string): string | null {
  const trusted = trustedCompanyPortalUrl(companyCode);
  const fromPayload = payloadBase?.trim();
  if (fromPayload) {
    if (isAllowedTestOverride(fromPayload)) return fromPayload.replace(/\/+$/, "");
    return trusted ?? null;
  }
  return trusted ?? null;
}