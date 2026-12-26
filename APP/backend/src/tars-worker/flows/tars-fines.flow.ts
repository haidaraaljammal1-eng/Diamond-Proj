import type { TarsPortalJob } from "@prisma/client";
import type { PortalFlowContext } from "src/tars-worker/flows/flow-context";
import { ensurePortalSession } from "src/tars-worker/flows/session-recovery";
import { mapTarsFineRow, type ParsedTarsFineRow } from "src/modules/integrations/tars-portal/fines/fines.mapper";
import type { TarsFinesPullPayload } from "src/modules/integrations/tars-portal/fines/types";
import { resolvePortalBaseUrl } from "src/modules/integrations/tars-portal/portal-base-url";
import { utcToDubaiPortalParam } from "src/modules/integrations/tars-portal/fines/dubai-time";
import { ingestObservations, loadPortalAccountView } from "src/tars-worker/portal-flow-runtime";
import { loadTarsSelectors, requireSelector } from "src/tars-worker/selectors/load";

/** Whole AED from the fake/office fines row. Missing stays missing; never coerce to 0. */
export function parseTarsFineAmountAed(raw: string | null | undefined): number | null {
  if (raw == null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!/^\d+$/.test(trimmed)) return null;
  const amount = Number(trimmed);
  if (!Number.isInteger(amount) || amount < 0) return null;
  return amount;
}

export async function runTarsFinesFlow(
  job: TarsPortalJob,
  ctx: PortalFlowContext,
): Promise<{ result: Record<string, unknown>; errorCode?: string; evidenceKey?: string }> {
  const account = await loadPortalAccountView(ctx, job.companyId, job.portal);
  if (!account?.enabled) return { result: {}, errorCode: "SELECTOR_NOT_CONFIGURED" };
  const dryRun = account.dryRun;

  const payload = (job.payload ?? {}) as TarsFinesPullPayload;
  const baseUrl = resolvePortalBaseUrl(account.companyCode, payload.portalBaseUrl);
  if (!baseUrl) return { result: {}, errorCode: "SELECTOR_NOT_CONFIGURED" };
  const selectors = loadTarsSelectors();
  const session = await ensurePortalSession({ job, ctx, account, baseUrl, selectors });
  if (!session.ok) {
    return { result: {}, errorCode: session.errorCode, evidenceKey: session.evidenceKey };
  }
  const page = session.page;
  try {
    const from = payload.rangeFrom ? encodeURIComponent(utcToDubaiPortalParam(payload.rangeFrom)) : "";
    const to = payload.rangeTo ? encodeURIComponent(utcToDubaiPortalParam(payload.rangeTo)) : "";
    const plateQuery = payload.plateNumber ? `plate=${encodeURIComponent(payload.plateNumber)}&` : "";
    await page.goto(`${baseUrl}/fines?${plateQuery}from=${from}&to=${to}`, {
      waitUntil: "domcontentloaded",
      timeout: 30_000,
    });
    await page.locator(requireSelector(selectors, "finesSearch")).click().catch(() => undefined);
    const rawRows = await page.$$eval('[data-testid="fine-row"]', (nodes) =>
      nodes.map((node) => ({
        ticketNumber: node.getAttribute("data-ticket") ?? "",
        plate: node.getAttribute("data-plate") ?? "",
        amountAed: node.getAttribute("data-amount"),
        occurredAt: node.getAttribute("data-occurred-at") ?? "",
        externalReference: node.getAttribute("data-reference") ?? "",
      })),
    );
    const parsed: ParsedTarsFineRow[] = rawRows
      .filter((r) => r.ticketNumber && r.occurredAt)
      .flatMap((r) => {
        const amountAed = parseTarsFineAmountAed(r.amountAed);
        if (amountAed == null) return [];
        return [
          {
            ticketNumber: r.ticketNumber,
            plate: r.plate || payload.plateNumber!,
            amountAed,
            occurredAt: new Date(r.occurredAt),
            externalReference: r.externalReference || r.ticketNumber,
          },
        ];
      })
      .filter((r) => Number.isInteger(r.amountAed) && r.amountAed > 0 && !Number.isNaN(r.occurredAt.getTime()));

    const observations = parsed
      .map((row) => mapTarsFineRow(row))
      .filter((row): row is NonNullable<typeof row> => row != null);

    if (dryRun) {
      return {
        result: {
          dryRun: true,
          rowCount: observations.length,
          rejectedCount: rawRows.length - parsed.length,
          contractId: payload.contractId ?? null,
          sessionRecovered: session.recovered,
        },
      };
    }
    const stats = await ingestObservations(ctx, {
      companyId: job.companyId,
      portal: "TARS",
      syncKind: "FINES",
      observations,
      rejectedCount: rawRows.length - parsed.length,
    });
    return { result: { ...stats, contractId: payload.contractId ?? null } };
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