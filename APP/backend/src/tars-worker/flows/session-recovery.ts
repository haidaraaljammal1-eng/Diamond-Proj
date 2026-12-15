import type { TarsPortalJob } from "@prisma/client";
import type { BrowserContext, Page } from "playwright";
import { getCompanyPortalContext, saveContextStorage } from "../browser/context-manager";
import type { PortalFlowContext } from "./flow-context";
import {
  clearPortalLoginOtp,
  markJobWaitingOtp,
  notifyLoginOtpRequired,
  setPortalSessionStatus,
  waitForLoginOtp,
  type PortalAccountView,
} from "../portal-flow-runtime";
import { requireSelector } from "../selectors/load";
import type { PortalSelectors } from "../selectors/types";
import {
  portalProfileOrigins,
  resolvePortalProfile,
  type PortalProfile,
} from "../portal-profile";
import { portalLocator } from "../portal-locator";

export type EnsuredPortalSession =
  | { ok: true; context: BrowserContext; page: Page; recovered: boolean; profile: PortalProfile }
  | { ok: false; errorCode: string; evidenceKey?: string };

function locate(page: Page, selectors: PortalSelectors, key: string) {
  return portalLocator(page, requireSelector(selectors, key));
}

export async function ensurePortalSession({
  job,
  ctx,
  account,
  baseUrl,
  selectors,
}: {
  job: TarsPortalJob;
  ctx: PortalFlowContext;
  account: PortalAccountView;
  baseUrl: string;
  selectors: PortalSelectors;
}): Promise<EnsuredPortalSession> {
  const profile = resolvePortalProfile(baseUrl);
  if (!profile) return { ok: false, errorCode: "SELECTOR_NOT_CONFIGURED" };
  const trustedOrigins = portalProfileOrigins(profile);
  const { companyId, portal } = job;
  const storageStateJson = await ctx.transport.getSession(companyId, portal, ctx.workerId);
  const context = await getCompanyPortalContext({ companyId, portal, storageStateJson });
  const page = await context.newPage();
  if (!process.env.DIAMOND_INSTANCE)
    await page.route("**/*", (route) =>
      trustedOrigins.includes(new URL(route.request().url()).origin)
        ? route.fallback()
        : route.abort(),
    );
  page.setDefaultTimeout(profile.kind === "real" ? 20000 : 8000);
  let success = false;
  let pending: Awaited<ReturnType<typeof markJobWaitingOtp>> | undefined;
  let failure = "AUTH_INTERRUPTED";
  const status = (sessionStatus: string, lastFailureCode: string | null = null) =>
    setPortalSessionStatus(ctx, companyId, portal, {
      sessionStatus,
      lastFailureCode,
      ...(sessionStatus === "ACTIVE"
        ? { ...(pending ? { lastLoginAt: new Date() } : {}), sessionExpiresAt: null }
        : {}),
    });
  function reject(code: string): never {
    failure = code;
    throw Error(code);
  }
  const assertTrusted = async () => {
    const u = new URL(page.url());
    if (!trustedOrigins.includes(u.origin)) reject("UNTRUSTED_PORTAL_ORIGIN");
    for (const [sel, code] of profile.blocks)
      if (await page.locator(sel).isVisible().catch(() => false)) reject(code);
  };
  const navigate = async (href: string) => {
    const res = await page.goto(new URL(href, baseUrl).href, {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    });
    if (res?.status() === 429) reject("AUTH_RATE_LIMITED");
    if (!res?.ok() && res?.status() !== 304) reject("AUTH_INTERRUPTED");
    await assertTrusted();
  };
  const isAuthenticated = async (): Promise<boolean> => {
    if (profile.kind === "synthetic") {
      return page.locator(profile.authenticated).isVisible();
    }
    const u = new URL(page.url());
    if (u.origin !== profile.portalOrigin || !u.pathname.startsWith(profile.dashboardPath))
      return false;
    const heading = await locate(page, selectors, profile.dashboardHeadingSelectorKey).isVisible();
    const logout = await locate(page, selectors, profile.logoutSelectorKey).isVisible();
    return heading && logout;
  };
  try {
    let active = false;
    if (storageStateJson) {
      const dash =
        profile.kind === "synthetic" ? profile.dashboard : profile.dashboardPath;
      await navigate(dash);
      active = await isAuthenticated();
      if (!active && profile.kind === "synthetic" && !(await page.locator(profile.expired).isVisible()))
        reject("PORTAL_UI_CHANGED");
      if (!active && profile.kind === "real") {
        /* session may have expired — fall through to login */
      }
    }
    if (!active) {
      await status("LOGGING_IN");
      const entry = profile.kind === "synthetic" ? profile.login : profile.dashboardPath;
      await navigate(entry);
      const creds = await ctx.transport.getAccountSecrets(companyId, portal, ctx.workerId);
      if (!creds) reject("CREDENTIALS_MISSING");
      await locate(page, selectors, "loginUsername").fill(creds.username);
      await locate(page, selectors, "loginPassword").fill(creds.password);
      await assertTrusted();
      await locate(page, selectors, "loginSubmit").click();
      await assertTrusted();
      if (profile.kind === "real") {
        const mobile = locate(page, selectors, "otpDeliveryMobile");
        const mobileVisible = await mobile.isVisible().catch(() => false);
        if (mobileVisible) await mobile.click();
        else {
          const email = locate(page, selectors, "otpDeliveryEmail");
          if (!(await email.isVisible().catch(() => false))) reject("HUMAN_VERIFICATION_REQUIRED");
          await email.click();
        }
      } else {
        const channel = page.locator(profile.sms);
        const sms = (await channel.isVisible()) && (await channel.isEnabled());
        const selected = sms ? channel : page.locator(profile.email);
        await selected.check();
      }
      let otpDestination = "SMS";
      if (profile.kind === "synthetic") {
        const channel = page.locator(profile.sms);
        const sms = (await channel.isVisible()) && (await channel.isEnabled());
        const selected = sms ? channel : page.locator(profile.email);
        const suffix = sms ? await channel.getAttribute("data-masked-suffix") : null;
        otpDestination = sms
          ? "SMS" + (suffix && /^\d{2}$/.test(suffix) ? " ***" + suffix : "")
          : "Email";
        if (!(await selected.isVisible()) || !(await selected.isEnabled()))
          reject("HUMAN_VERIFICATION_REQUIRED");
      }
      pending = await markJobWaitingOtp(ctx, job.id, otpDestination);
      const deadline = Date.now() + 180000;
      const send =
        profile.kind === "real"
          ? locate(page, selectors, "otpSend")
          : page.locator(profile.send);
      await send.click();
      await assertTrusted();
      const input = locate(page, selectors, "otpInput");
      await input.waitFor({ state: "visible" });
      await notifyLoginOtpRequired(ctx, job, account.legalNameEn);
      const end = Math.min(deadline, Date.parse(pending.expiresAt));
      const code = await waitForLoginOtp(ctx, companyId, portal, end - Date.now(), 1000, pending);
      if (!code || Date.now() >= end) reject("PORTAL_LOGIN_OTP_TIMEOUT");
      await assertTrusted();
      await input.fill(code);
      await locate(page, selectors, "otpSubmit").click();
      if (profile.kind === "synthetic" && (await page.locator(profile.rejected).isVisible()))
        reject("PORTAL_LOGIN_OTP_INVALID");
      const dash =
        profile.kind === "synthetic" ? profile.dashboard : profile.dashboardPath;
      await navigate(dash);
      if (!(await isAuthenticated())) reject("PORTAL_SESSION_EXPIRED");
      await ctx.transport.putSession(
        companyId,
        portal,
        await saveContextStorage(context),
        ctx.workerId,
      );
    }
    await status("ACTIVE");
    success = true;
    return { ok: true, context, page, recovered: !active, profile };
  } catch {
    await status(failure === "PORTAL_LOGIN_OTP_TIMEOUT" ? "LOGGED_OUT" : "ERROR", failure).catch(
      () => undefined,
    );
    return { ok: false, errorCode: failure };
  } finally {
    if (pending) await clearPortalLoginOtp(ctx, companyId, portal, pending).catch(() => undefined);
    if (!success) await page.close().catch(() => undefined);
  }
}