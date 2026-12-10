import type { TarsPortalJob } from "@prisma/client";
import { env } from "src/config/env";
import { getCompanyPortalContext } from "src/tars-worker/browser/context-manager";
import { captureEvidence } from "src/tars-worker/browser/evidence";
import { humanPause } from "src/tars-worker/browser/pacing";
import type { PortalFlowContext } from "src/tars-worker/flows/flow-context";
import { resolvePortalBaseUrl } from "src/modules/integrations/tars-portal/portal-base-url";
import { createPortalAccountService } from "src/modules/integrations/tars-portal/portal-account.service";
import { TarsPortalErrorCode } from "src/modules/integrations/tars-portal/tars-portal.errors";
import { getTarsPortalConfig } from "src/modules/integrations/tars-portal/tars-portal.config";
import { loadTarsSelectors, requireSelector } from "src/tars-worker/selectors/load";

export function isDryRunAccount(account: { dryRun: boolean }): boolean {
  if (account.dryRun) return true;
  return getTarsPortalConfig().dryRunDefault ?? env.TARS_PORTAL_DRY_RUN_DEFAULT;
}

export async function resolveTarsFlowContext(
  job: TarsPortalJob,
  ctx: PortalFlowContext,
): Promise<
  | {
      ok: true;
      prisma: NonNullable<PortalFlowContext["prisma"]>;
      accounts: ReturnType<typeof createPortalAccountService>;
      baseUrl: string;
      selectors: ReturnType<typeof loadTarsSelectors>;
      dryRun: boolean;
      page: import("playwright").Page;
      context: import("playwright").BrowserContext;
    }
  | { ok: false; errorCode: string }
> {
  if (!ctx.prisma) return { ok: false, errorCode: "NETWORK_ERROR" };
  const accounts = createPortalAccountService(ctx.prisma);
  const account = await accounts.getAccount(job.companyId, job.portal);
  if (!account?.enabled) return { ok: false, errorCode: "SELECTOR_NOT_CONFIGURED" };

  const company = await ctx.prisma.operatingCompany.findUniqueOrThrow({
    where: { id: job.companyId },
    select: { code: true },
  });
  const payload = (job.payload ?? {}) as { portalBaseUrl?: string };
  const baseUrl = resolvePortalBaseUrl(company.code, payload.portalBaseUrl);
  if (!baseUrl) return { ok: false, errorCode: "SELECTOR_NOT_CONFIGURED" };

  const selectors = loadTarsSelectors();
  const storageStateJson = await ctx.transport.getSession(job.companyId, job.portal, ctx.workerId);
  const context = await getCompanyPortalContext({
    companyId: job.companyId,
    portal: job.portal,
    storageStateJson,
  });
  const page = await context.newPage();
  return {
    ok: true,
    prisma: ctx.prisma,
    accounts,
    baseUrl,
    selectors,
    dryRun: isDryRunAccount(account),
    page,
    context,
  };
}

export async function dryRunStopBeforeSubmit(
  page: import("playwright").Page,
  evidenceKey: string,
): Promise<{ evidenceKey: string; errorCode: string }> {
  const evidence = await captureEvidence(page, evidenceKey);
  return { evidenceKey: evidence.evidenceKey, errorCode: TarsPortalErrorCode.TARS_DRY_RUN };
}

export async function clickSelector(page: import("playwright").Page, selector: string): Promise<void> {
  await humanPause();
  await page.locator(selector).click();
}

export function flowQuery(job: TarsPortalJob): Record<string, unknown> {
  const payload = job.payload;
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    return payload as Record<string, unknown>;
  }
  return {};
}

export function selector(selectors: ReturnType<typeof loadTarsSelectors>, key: string): string {
  return requireSelector(selectors, key);
}