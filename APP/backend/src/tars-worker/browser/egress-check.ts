import type { Page } from "playwright";
import { getTarsPortalConfig } from "src/modules/integrations/tars-portal/tars-portal.config";

export interface GeoProbeResult {
  countryCode: string;
  blocked: boolean;
  errorCode?: string;
}

export async function probeEgressCountry(page: Page, geoUrl: string): Promise<GeoProbeResult> {
  const expect = getTarsPortalConfig().expectCountry.toUpperCase();
  try {
    const response = await page.goto(geoUrl, { waitUntil: "domcontentloaded", timeout: 20_000 });
    if (!response) {
      return { countryCode: "", blocked: true, errorCode: "NETWORK_ERROR" };
    }
    if (response.status() === 403) {
      return { countryCode: "", blocked: true, errorCode: "EGRESS_BLOCKED" };
    }
    const body = await page.textContent("body");
    let country = "";
    try {
      const json = JSON.parse(body?.trim() ?? "{}") as { country?: string; countryCode?: string };
      country = (json.countryCode ?? json.country ?? "").toUpperCase();
    } catch {
      country = (body ?? "").trim().toUpperCase();
    }
    const blocked = country !== expect;
    return { countryCode: country, blocked, errorCode: blocked ? "EGRESS_BLOCKED" : undefined };
  } catch {
    return { countryCode: "", blocked: true, errorCode: "NETWORK_ERROR" };
  }
}