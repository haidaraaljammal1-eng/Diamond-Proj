import { resolvePortalBaseUrl } from "src/modules/integrations/tars-portal/portal-base-url";

export function trustedPortalOrigins(companyCode: string): string[] {
  const base = resolvePortalBaseUrl(companyCode);
  if (!base) return [];
  try {
    const origin = new URL(base).origin;
    return [origin];
  } catch {
    return [];
  }
}

export function isTrustedPortalNavigation(companyCode: string, urlString: string): boolean {
  const allowed = trustedPortalOrigins(companyCode);
  if (allowed.length === 0) return false;
  try {
    const origin = new URL(urlString).origin;
    return allowed.includes(origin);
  } catch {
    return false;
  }
}