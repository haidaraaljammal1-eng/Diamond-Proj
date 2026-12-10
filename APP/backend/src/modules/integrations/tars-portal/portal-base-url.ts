import { env } from "src/config/env";

/** Resolves portal base URL for worker jobs — fake portal URL wins via job payload. */
export function resolvePortalBaseUrl(companyCode: string, payloadBase?: string): string | null {
  const fromPayload = payloadBase?.trim();
  if (fromPayload) return fromPayload.replace(/\/+$/, "");
  const code = companyCode.trim().toUpperCase();
  if (code === "UNIQUE") {
    const url = env.TARS_UNIQUE_BASE_URL?.trim();
    return url || null;
  }
  if (code === "ELITE") {
    const url = env.TARS_ELITE_BASE_URL?.trim();
    return url || null;
  }
  return null;
}