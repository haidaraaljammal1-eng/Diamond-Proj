import type { TarsPortalJob } from "@prisma/client";
import { Readable } from "node:stream";
import type { PortalFlowContext } from "src/tars-worker/flows/flow-context";
import { ensurePortalSession } from "src/tars-worker/flows/session-recovery";
import { mapSalikTripRow } from "src/modules/integrations/tars-portal/fines/fines.mapper";
import { parseSalikExcelBuffer } from "src/modules/integrations/tars-portal/fines/salik-excel.parser";
import type { TarsFinesPullPayload } from "src/modules/integrations/tars-portal/fines/types";
import { resolvePortalBaseUrl } from "src/modules/integrations/tars-portal/portal-base-url";
import { utcToDubaiPortalParam } from "src/modules/integrations/tars-portal/fines/dubai-time";
import { ingestObservations, loadPortalAccountView } from "src/tars-worker/portal-flow-runtime";
import { loadSalikSelectors, requireSelector } from "src/tars-worker/selectors/load";

async function readDownloadBuffer(download: import("playwright").Download): Promise<Buffer> {
  const stream = await download.createReadStream();
  if (!stream) throw new Error("DOWNLOAD_EMPTY");
  const chunks: Buffer[] = [];
  for await (const chunk of stream as Readable) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

export async function runSalikTripsFlow(
  job: TarsPortalJob,
  ctx: PortalFlowContext,
): Promise<{ result: Record<string, unknown>; errorCode?: string; evidenceKey?: string }> {
  const account = await loadPortalAccountView(ctx, job.companyId, job.portal);
  if (!account?.enabled) return { result: {}, errorCode: "SELECTOR_NOT_CONFIGURED" };
  const dryRun = account.dryRun;

  const payload = (job.payload ?? {}) as TarsFinesPullPayload;
  const baseUrl = resolvePortalBaseUrl(account.companyCode, payload.portalBaseUrl);
  if (!baseUrl) return { result: {}, errorCode: "SELECTOR_NOT_CONFIGURED" };

  const selectors = loadSalikSelectors();
  const session = await ensurePortalSession({ job, ctx, account, baseUrl, selectors });
  if (!session.ok) {
    return { result: {}, errorCode: session.errorCode, evidenceKey: session.evidenceKey };
  }
  const page = session.page;
  try {
    const from = payload.rangeFrom ? encodeURIComponent(utcToDubaiPortalParam(payload.rangeFrom)) : "";
    const to = payload.rangeTo ? encodeURIComponent(utcToDubaiPortalParam(payload.rangeTo)) : "";
    await page.goto(`${baseUrl}/salik-trips?from=${from}&to=${to}`, {
      waitUntil: "domcontentloaded",
      timeout: 30_000,
    });
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 30_000 }),
      page.locator(requireSelector(selectors, "exportExcel")).click(),
    ]);
    const buffer = await readDownloadBuffer(download);
    const parsed = await parseSalikExcelBuffer(buffer);
    const observations = parsed.rows
      .map((row) => mapSalikTripRow(row))
      .filter((row): row is NonNullable<typeof row> => row != null);
    if (dryRun) {
      return {
        result: {
          dryRun: true,
          rowCount: observations.length,
          rejectedCount: parsed.rejected.length,
          sessionRecovered: session.recovered,
        },
      };
    }
    const stats = await ingestObservations(ctx, {
      companyId: job.companyId,
      portal: "SALIK",
      syncKind: "SALIK",
      observations,
      rejectedCount: parsed.rejected.length,
    });
    return { result: { ...stats } };
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (message.includes("SELECTOR_NOT_CONFIGURED")) {
      return { result: {}, errorCode: "SELECTOR_NOT_CONFIGURED" };
    }
    return { result: {}, errorCode: "NETWORK_ERROR" };
  } finally {
    await page.close();
  }
}