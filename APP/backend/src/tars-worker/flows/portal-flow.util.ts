import type { TarsPortalJob } from "@prisma/client";
import { env } from "src/config/env";
import { ensurePortalSession } from "./session-recovery";
import { captureEvidence } from "src/tars-worker/browser/evidence";
import { humanPause } from "src/tars-worker/browser/pacing";
import type { PortalFlowContext } from "src/tars-worker/flows/flow-context";
import { resolvePortalBaseUrl } from "src/modules/integrations/tars-portal/portal-base-url";
import { TarsPortalErrorCode } from "src/modules/integrations/tars-portal/tars-portal.errors";
import { getTarsPortalConfig } from "src/modules/integrations/tars-portal/tars-portal.config";
import { loadTarsSelectors, requireSelector } from "src/tars-worker/selectors/load";
import { portalLocator } from "src/tars-worker/portal-locator";
import { loadPortalAccountView } from "src/tars-worker/portal-flow-runtime";
import {
  assertPortalEnabledBeforeMutation,
  isPortalClaimEnvironmentReady,
} from "src/modules/integrations/tars-portal/portal-claim.policy";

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
      baseUrl: string;
      selectors: ReturnType<typeof loadTarsSelectors>;
      dryRun: boolean;
      page: import("playwright").Page;
      context: import("playwright").BrowserContext;
    }
  | { ok: false; errorCode: string }
> {
  if (!isPortalClaimEnvironmentReady()) {
    return { ok: false, errorCode: "SELECTOR_NOT_CONFIGURED" };
  }
  const account = await loadPortalAccountView(ctx, job.companyId, job.portal);
  if (!account?.enabled) return { ok: false, errorCode: "SELECTOR_NOT_CONFIGURED" };
  if (ctx.prisma) {
    const gate = await assertPortalEnabledBeforeMutation(ctx.prisma, job);
    if (!gate.ok) return { ok: false, errorCode: gate.errorCode };
  }

  const payload = (job.payload ?? {}) as { portalBaseUrl?: string };
  const baseUrl = resolvePortalBaseUrl(account.companyCode, payload.portalBaseUrl);
  if (!baseUrl) return { ok: false, errorCode: "SELECTOR_NOT_CONFIGURED" };

  const selectors = loadTarsSelectors();
  const session = await ensurePortalSession({ job, ctx, account, selectors, baseUrl });
  if (!session.ok) return session;
  const { context, page } = session;
  return {
    ok: true,
    baseUrl,
    selectors,
    dryRun: account.dryRun || isDryRunAccount(account),
    page,
    context,
  };
}

export async function dryRunStopBeforeSubmit(
  page: import("playwright").Page,
  evidenceKey: string,
  ctx?: PortalFlowContext,
): Promise<{ evidenceKey: string; errorCode: string }> {
  const evidence = await captureEvidence(page, evidenceKey, ctx);
  return { evidenceKey: evidence.evidenceKey, errorCode: TarsPortalErrorCode.TARS_DRY_RUN };
}

export async function clickSelector(page: import("playwright").Page, selector: string): Promise<void> {
  await humanPause();
  await portalLocator(page, selector).click();
}

export function locateSelector(
  page: import("playwright").Page,
  selectors: ReturnType<typeof loadTarsSelectors>,
  key: string,
) {
  return portalLocator(page, selector(selectors, key));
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
