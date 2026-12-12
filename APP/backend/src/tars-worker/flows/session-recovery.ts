import type { TarsPortalJob } from "@prisma/client";
import type { BrowserContext, Page } from "playwright";
import { getCompanyPortalContext, saveContextStorage } from "src/tars-worker/browser/context-manager";
import { captureEvidence } from "src/tars-worker/browser/evidence";
import { humanPause } from "src/tars-worker/browser/pacing";
import { TarsPortalErrorCode } from "src/modules/integrations/tars-portal/tars-portal.errors";
import { isTrustedPortalNavigation } from "src/modules/integrations/tars-portal/portal-trusted-origin";
import type { PortalFlowContext } from "src/tars-worker/flows/flow-context";
import type { PortalAccountView } from "src/tars-worker/portal-flow-runtime";
import {
  clearPortalLoginOtp,
  notifyLoginOtpRequired,
  setPortalSessionStatus,
  waitForLoginOtp,
} from "src/tars-worker/portal-flow-runtime";
import { sessionActiveOnPortal } from "src/tars-worker/flows/login.flow";
import { requireSelector } from "src/tars-worker/selectors/load";
import type { PortalSelectors } from "src/tars-worker/selectors/types";

const OTP_WAIT_MS = 3 * 60_000;
const OTP_POLL_MS = 2_000;
const SESSION_TTL_MS = 12 * 60 * 60_000;

export type EnsuredPortalSession =
  | { ok: true; context: BrowserContext; page: Page; recovered: boolean }
  | { ok: false; errorCode: string; evidenceKey?: string };

/**
 * Open a portal page on the saved session. When the saved session is expired
 * or invalid, perform the portal login (username/password, then staff OTP
 * handoff) instead of letting the flow fail against the login page, save the
 * fresh session, and continue. The caller always closes the returned page.
 */
export async function ensurePortalSession(input: {
  job: TarsPortalJob;
  ctx: PortalFlowContext;
  account: PortalAccountView;
  baseUrl: string;
  selectors: PortalSelectors;
}): Promise<EnsuredPortalSession> {
  const { job, ctx, account, baseUrl, selectors } = input;
  const storageStateJson = await ctx.transport.getSession(job.companyId, job.portal, ctx.workerId);
  const context = await getCompanyPortalContext({
    companyId: job.companyId,
    portal: job.portal,
    storageStateJson,
  });
  const page = await context.newPage();
  try {
    if (storageStateJson && (await sessionActiveOnPortal(page, baseUrl))) {
      if (account.sessionStatus !== "ACTIVE") {
        await setPortalSessionStatus(ctx, job.companyId, job.portal, {
          sessionStatus: "ACTIVE",
          lastFailureCode: null,
          lastLoginAt: new Date(),
        }).catch(() => undefined);
      }
      return { ok: true, context, page, recovered: false };
    }

    // Saved session expired/invalid: recover by logging in.
    await setPortalSessionStatus(ctx, job.companyId, job.portal, {
      sessionStatus: "LOGGING_IN",
    }).catch(() => undefined);
    const creds = await ctx.transport.getAccountSecrets(job.companyId, job.portal, ctx.workerId);
    if (!creds) {
      await setPortalSessionStatus(ctx, job.companyId, job.portal, {
        sessionStatus: "ERROR",
        lastFailureCode: "CREDENTIALS_MISSING",
      }).catch(() => undefined);
      await page.close();
      return { ok: false, errorCode: "SELECTOR_NOT_CONFIGURED" };
    }

    await humanPause();
    await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 20_000 });
    if (!isTrustedPortalNavigation(baseUrl, page.url())) {
      await page.close();
      return { ok: false, errorCode: "UNTRUSTED_PORTAL_ORIGIN" };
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

    if (page.url().includes("/otp")) {
      await setPortalSessionStatus(ctx, job.companyId, job.portal, {
        sessionStatus: "WAITING_OTP",
      }).catch(() => undefined);
      await notifyLoginOtpRequired(ctx, job, account.legalNameEn);
      const code = await waitForLoginOtp(ctx, job.companyId, job.portal, OTP_WAIT_MS, OTP_POLL_MS);
      if (!code) {
        await clearPortalLoginOtp(ctx, job.companyId, job.portal);
        await setPortalSessionStatus(ctx, job.companyId, job.portal, {
          sessionStatus: "LOGGED_OUT",
          lastFailureCode: TarsPortalErrorCode.PORTAL_LOGIN_OTP_TIMEOUT,
        }).catch(() => undefined);
        const evidence = await captureEvidence(page, `${job.id}-recovery-otp-timeout-${job.attempt}`, ctx);
        await page.close();
        return {
          ok: false,
          errorCode: TarsPortalErrorCode.PORTAL_LOGIN_OTP_TIMEOUT,
          evidenceKey: evidence.evidenceKey,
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
      const evidence = await captureEvidence(page, `${job.id}-recovery-login-${job.attempt}`, ctx);
      await setPortalSessionStatus(ctx, job.companyId, job.portal, {
        sessionStatus: "ERROR",
        lastFailureCode: TarsPortalErrorCode.PORTAL_SESSION_EXPIRED,
      }).catch(() => undefined);
      await page.close();
      return {
        ok: false,
        errorCode: TarsPortalErrorCode.PORTAL_SESSION_EXPIRED,
        evidenceKey: evidence.evidenceKey,
      };
    }

    const state = await saveContextStorage(context);
    await ctx.transport.putSession(job.companyId, job.portal, state, ctx.workerId);
    await setPortalSessionStatus(ctx, job.companyId, job.portal, {
      sessionStatus: "ACTIVE",
      lastFailureCode: null,
      lastLoginAt: new Date(),
      sessionExpiresAt: new Date(Date.now() + SESSION_TTL_MS),
    }).catch(() => undefined);
    return { ok: true, context, page, recovered: true };
  } catch (err) {
    await page.close().catch(() => undefined);
    const message = err instanceof Error ? err.message : "";
    if (message.includes("SELECTOR_NOT_CONFIGURED")) {
      return { ok: false, errorCode: "SELECTOR_NOT_CONFIGURED" };
    }
    return { ok: false, errorCode: "NETWORK_ERROR" };
  }
}
