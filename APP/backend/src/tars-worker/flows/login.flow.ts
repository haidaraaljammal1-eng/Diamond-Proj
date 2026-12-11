import type { TarsPortalJob } from "@prisma/client";
import { getCompanyPortalContext, saveContextStorage } from "src/tars-worker/browser/context-manager";
import { captureEvidence } from "src/tars-worker/browser/evidence";
import { humanPause } from "src/tars-worker/browser/pacing";
import type { PortalFlowContext } from "src/tars-worker/flows/flow-context";
import { loadSalikSelectors, loadTarsSelectors, requireSelector } from "src/tars-worker/selectors/load";
import { TarsPortalErrorCode } from "src/modules/integrations/tars-portal/tars-portal.errors";
import { resolvePortalBaseUrl } from "src/modules/integrations/tars-portal/portal-base-url";
import { isTrustedPortalNavigation } from "src/modules/integrations/tars-portal/portal-trusted-origin";
import {
  clearPortalLoginOtp,
  loadPortalAccountView,
  markJobWaitingOtp,
  notifyLoginOtpRequired,
  setPortalSessionStatus,
  waitForLoginOtp,
} from "src/tars-worker/portal-flow-runtime";

const OTP_WAIT_MS = 3 * 60_000;
const OTP_POLL_MS = 2_000;

async function sessionActiveOnPortal(page: import("playwright").Page, baseUrl: string): Promise<boolean> {
  await page.goto(`${baseUrl}/home`, { waitUntil: "domcontentloaded", timeout: 20_000 }).catch(() => undefined);
  const marker = await page.locator('[data-testid="session-active"]').count();
  return marker > 0;
}

export async function runLoginFlow(
  job: TarsPortalJob,
  ctx: PortalFlowContext,
): Promise<{ result: Record<string, unknown>; evidenceKey?: string; errorCode?: string }> {
  const account = await loadPortalAccountView(ctx, job.companyId, job.portal);
  if (!account?.enabled) return { result: {}, errorCode: "SELECTOR_NOT_CONFIGURED" };

  const payload = (job.payload ?? {}) as { portalBaseUrl?: string };
  const baseUrl = resolvePortalBaseUrl(account.companyCode, payload.portalBaseUrl);
  if (!baseUrl) return { result: {}, errorCode: "SELECTOR_NOT_CONFIGURED" };

  const selectors = job.portal === "SALIK" ? loadSalikSelectors() : loadTarsSelectors();
  const storageStateJson = await ctx.transport.getSession(job.companyId, job.portal, ctx.workerId);
  const context = await getCompanyPortalContext({
    companyId: job.companyId,
    portal: job.portal,
    storageStateJson,
  });
  const page = await context.newPage();
  try {
    await setPortalSessionStatus(ctx, job.companyId, job.portal, { sessionStatus: "LOGGING_IN" });
  } catch {
    await page.close();
    return { result: {}, errorCode: "NETWORK_ERROR" };
  }

  try {
    await humanPause();
    if (account.sessionStatus === "ACTIVE" && storageStateJson) {
      if (await sessionActiveOnPortal(page, baseUrl)) {
        await setPortalSessionStatus(ctx, job.companyId, job.portal, {
          sessionStatus: "ACTIVE",
          lastFailureCode: null,
          lastLoginAt: new Date(),
        });
        return { result: { session: "active", reused: true } };
      }
    }

    const creds = await ctx.transport.getAccountSecrets(job.companyId, job.portal, ctx.workerId);
    if (!creds) {
      await setPortalSessionStatus(ctx, job.companyId, job.portal, {
        sessionStatus: "ERROR",
        lastFailureCode: "CREDENTIALS_MISSING",
      });
      return { result: {}, errorCode: "SELECTOR_NOT_CONFIGURED" };
    }

    await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 20_000 });
    if (!isTrustedPortalNavigation(account.companyCode, page.url())) {
      return { result: {}, errorCode: "UNTRUSTED_PORTAL_ORIGIN" };
    }
    await page.locator(requireSelector(selectors, "loginUsername")).fill(creds.username);
    await page.locator(requireSelector(selectors, "loginPassword")).fill(creds.password);
    await humanPause();
    await Promise.all([
      page.waitForURL((url) => url.pathname.includes("otp") || url.pathname.includes("home"), {
        timeout: 20_000,
      }),
      page.locator(requireSelector(selectors, "loginSubmit")).click(),
    ]);

    const onOtp = page.url().includes("/otp");
    if (onOtp) {
      await setPortalSessionStatus(ctx, job.companyId, job.portal, { sessionStatus: "WAITING_OTP" });
      await markJobWaitingOtp(ctx, job.id);
      await notifyLoginOtpRequired(ctx, job, account.legalNameEn);

      const code = await waitForLoginOtp(ctx, job.companyId, job.portal, OTP_WAIT_MS, OTP_POLL_MS);
      if (!code) {
        await clearPortalLoginOtp(ctx, job.companyId, job.portal);
        await setPortalSessionStatus(ctx, job.companyId, job.portal, {
          sessionStatus: "LOGGED_OUT",
          lastFailureCode: TarsPortalErrorCode.PORTAL_LOGIN_OTP_TIMEOUT,
        });
        const evidence = await captureEvidence(page, `${job.id}-login-otp-timeout-${job.attempt}`, ctx);
        return {
          result: {},
          evidenceKey: evidence.evidenceKey,
          errorCode: TarsPortalErrorCode.PORTAL_LOGIN_OTP_TIMEOUT,
        };
      }

      await page.locator(requireSelector(selectors, "otpInput")).fill(code);
      try {
        await Promise.all([
          page.waitForURL((url) => url.pathname.includes("home"), { timeout: 20_000 }),
          page.locator(requireSelector(selectors, "otpSubmit")).click(),
        ]);
      } finally {
        await clearPortalLoginOtp(ctx, job.companyId, job.portal);
      }
    }

    if (!(await sessionActiveOnPortal(page, baseUrl))) {
      const evidence = await captureEvidence(page, `${job.id}-login-ui-${job.attempt}`, ctx);
      await setPortalSessionStatus(ctx, job.companyId, job.portal, {
        sessionStatus: "ERROR",
        lastFailureCode: TarsPortalErrorCode.PORTAL_UI_CHANGED,
      });
      return {
        result: {},
        evidenceKey: evidence.evidenceKey,
        errorCode: TarsPortalErrorCode.PORTAL_UI_CHANGED,
      };
    }

    const state = await saveContextStorage(context);
    await ctx.transport.putSession(job.companyId, job.portal, state, ctx.workerId);
    await setPortalSessionStatus(ctx, job.companyId, job.portal, {
      sessionStatus: "ACTIVE",
      lastFailureCode: null,
      lastLoginAt: new Date(),
      sessionExpiresAt: new Date(Date.now() + 12 * 60 * 60_000),
    });
    const evidence = await captureEvidence(page, `${job.id}-login-ok-${job.attempt}`, ctx);
    return { result: { session: "active" }, evidenceKey: evidence.evidenceKey };
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    const terminal = message.includes("SELECTOR_NOT_CONFIGURED");
    await setPortalSessionStatus(ctx, job.companyId, job.portal, {
      sessionStatus: "ERROR",
      lastFailureCode: terminal ? "SELECTOR_NOT_CONFIGURED" : "NETWORK_ERROR",
    }).catch(() => undefined);
    return { result: {}, errorCode: terminal ? "SELECTOR_NOT_CONFIGURED" : "NETWORK_ERROR" };
  } finally {
    await page.close();
  }
}