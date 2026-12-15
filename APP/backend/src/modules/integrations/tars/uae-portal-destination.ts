import { TARS_REAL_PORTAL_ORIGIN } from "src/tars-worker/selectors/tars-real.registry";
import {
  isAllowedTestOverride,
  trustedCompanyPortalUrl,
} from "src/modules/integrations/tars-portal/portal-base-url";

export { TARS_REAL_PORTAL_ORIGIN };

export function isExactTrustedTarsOrigin(origin: string): boolean {
  return origin === TARS_REAL_PORTAL_ORIGIN;
}

/** Acceptance grants require the canonical TARS origin, not merely https. */
export function assertAcceptanceGrantOrigin(origin: string): void {
  if (!isExactTrustedTarsOrigin(origin)) throw new Error("ORIGIN_NOT_TRUSTED");
}

/**
 * Resolves portal base URL for READ_ONLY_ACCEPTANCE jobs.
 * Grant origin, company trusted URL and optional payload override must share one origin.
 */
export function resolveAcceptancePortalBaseUrl(
  companyCode: string,
  grantOrigin: string,
  payloadBase?: string,
): string | null {
  if (!isExactTrustedTarsOrigin(grantOrigin)) return null;
  const trusted = trustedCompanyPortalUrl(companyCode);
  if (!trusted) return null;
  let trustedOrigin: string;
  try {
    trustedOrigin = new URL(trusted).origin;
  } catch {
    return null;
  }
  if (trustedOrigin !== grantOrigin) return null;
  const fromPayload = payloadBase?.trim();
  if (fromPayload) {
    if (isAllowedTestOverride(fromPayload)) return fromPayload.replace(/\/+$/, "");
    try {
      if (new URL(fromPayload).origin !== grantOrigin) return null;
    } catch {
      return null;
    }
    return fromPayload.replace(/\/+$/, "");
  }
  return trusted.replace(/\/+$/, "");
}

export function acceptancePortalDestinationConfigured(companyCode: string): boolean {
  const trusted = trustedCompanyPortalUrl(companyCode);
  if (!trusted) return false;
  try {
    return new URL(trusted).origin === TARS_REAL_PORTAL_ORIGIN;
  } catch {
    return false;
  }
}