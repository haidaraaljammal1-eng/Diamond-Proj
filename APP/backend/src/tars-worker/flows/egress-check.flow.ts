import type { TarsPortalJob } from "@prisma/client";
import { getCompanyPortalContext } from "src/tars-worker/browser/context-manager";
import { probeEgressCountry } from "src/tars-worker/browser/egress-check";
import { captureEvidence } from "src/tars-worker/browser/evidence";
import { humanPause } from "src/tars-worker/browser/pacing";
import type { PortalFlowContext } from "src/tars-worker/flows/flow-context";

export async function runEgressCheckFlow(
  job: TarsPortalJob,
  ctx: PortalFlowContext,
): Promise<{
  result: Record<string, unknown>;
  evidenceKey?: string;
  errorCode?: string;
}> {
  const payload = (job.payload ?? {}) as { geoUrl?: string; portalBaseUrl?: string };
  const base = payload.portalBaseUrl ?? payload.geoUrl;
  if (!base) return { result: {}, errorCode: "SELECTOR_NOT_CONFIGURED" };
  const geoUrl = base.includes("/geo") ? base : `${base.replace(/\/+$/, "")}/geo`;

  const context = await getCompanyPortalContext({
    companyId: job.companyId,
    portal: job.portal,
    storageStateJson: null,
  });
  const loginUrl = base.includes("/geo") ? base.replace(/\/geo.*$/, "") : base.replace(/\/+$/, "");
  const page = await context.newPage();
  try {
    await humanPause();
    const probe = await probeEgressCountry(page, geoUrl);
    await page.goto(loginUrl || geoUrl, { waitUntil: "domcontentloaded", timeout: 20_000 }).catch(() => undefined);
    const evidence = await captureEvidence(page, `${job.id}-egress-${job.attempt}`, ctx);
    if (probe.blocked) {
      return { result: { countryCode: probe.countryCode }, evidenceKey: evidence.evidenceKey, errorCode: probe.errorCode ?? "EGRESS_BLOCKED" };
    }
    return { result: { countryCode: probe.countryCode, ok: true }, evidenceKey: evidence.evidenceKey };
  } finally {
    await page.close();
  }
}