import type { TarsPortalJob } from "@prisma/client";
import { getCompanyPortalContext } from "src/tars-worker/browser/context-manager";
import type { PortalFlowContext } from "src/tars-worker/flows/flow-context";
import { mapTarsFineRow, type ParsedTarsFineRow } from "src/modules/integrations/tars-portal/fines/fines.mapper";
import type { TarsFinesPullPayload } from "src/modules/integrations/tars-portal/fines/types";
import { resolvePortalBaseUrl } from "src/modules/integrations/tars-portal/portal-base-url";
import { ingestObservations, loadPortalAccountView } from "src/tars-worker/portal-flow-runtime";
import { loadTarsSelectors, requireSelector } from "src/tars-worker/selectors/load";

export async function runTarsFinesFlow(
  job: TarsPortalJob,
  ctx: PortalFlowContext,
): Promise<{ result: Record<string, unknown>; errorCode?: string }> {
  const account = await loadPortalAccountView(ctx, job.companyId, job.portal);
  if (!account?.enabled) return { result: {}, errorCode: "SELECTOR_NOT_CONFIGURED" };
  const dryRun = account.dryRun;

  const payload = (job.payload ?? {}) as TarsFinesPullPayload;
  const baseUrl = resolvePortalBaseUrl(account.companyCode, payload.portalBaseUrl);
  if (!baseUrl) return { result: {}, errorCode: "SELECTOR_NOT_CONFIGURED" };
  const selectors = loadTarsSelectors();
  const storageStateJson = await ctx.transport.getSession(job.companyId, job.portal, ctx.workerId);
  const context = await getCompanyPortalContext({
    companyId: job.companyId,
    portal: job.portal,
    storageStateJson,
  });
  const page = await context.newPage();
  try {
    const from = payload.rangeFrom ? encodeURIComponent(payload.rangeFrom) : "";
    const to = payload.rangeTo ? encodeURIComponent(payload.rangeTo) : "";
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
        amountAed: Number(node.getAttribute("data-amount") ?? "0"),
        occurredAt: node.getAttribute("data-occurred-at") ?? "",
        externalReference: node.getAttribute("data-reference") ?? "",
      })),
    );
    const parsed: ParsedTarsFineRow[] = rawRows
      .filter((r) => r.ticketNumber && r.occurredAt)
      .map((r) => ({
        ticketNumber: r.ticketNumber,
        plate: r.plate || payload.plateNumber!,
        amountAed: Math.round(r.amountAed),
        occurredAt: new Date(r.occurredAt),
        externalReference: r.externalReference || r.ticketNumber,
      }))
      .filter((r) => r.amountAed > 0 && !Number.isNaN(r.occurredAt.getTime()));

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