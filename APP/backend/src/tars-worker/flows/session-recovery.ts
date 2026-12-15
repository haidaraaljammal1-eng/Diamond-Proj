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
import { fixtureProfile } from "../portal-profile";

export type EnsuredPortalSession =
  | { ok: true; context: BrowserContext; page: Page; recovered: boolean }
  | { ok: false; errorCode: string; evidenceKey?: string };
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
  const profile = fixtureProfile(baseUrl);
  if (!profile) return { ok: false, errorCode: "SELECTOR_NOT_CONFIGURED" };
  const { companyId, portal } = job;
  const storageStateJson = await ctx.transport.getSession(companyId, portal, ctx.workerId);
  const context = await getCompanyPortalContext({ companyId, portal, storageStateJson });
  const page = await context.newPage();
  if (!process.env.DIAMOND_INSTANCE)
    await page.route("**/*", (route) =>
      profile.origins.includes(new URL(route.request().url()).origin)
        ? route.fallback()
        : route.abort(),
    );
  page.setDefaultTimeout(8000);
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
  const check = async (path: string) => {
    const u = new URL(page.url());
    if (!profile.origins.includes(u.origin) || u.pathname !== path) reject("UNTRUSTED_PORTAL_ORIGIN");
    for (const [selector, code] of profile.blocks)
      if (await page.locator(selector).isVisible()) reject(code);
  };
  const navigate = async (path: string) => {
    const res = await page.goto(new URL(path, baseUrl).href, {
      waitUntil: "domcontentloaded",
      timeout: 20000,
    });
    if (res?.status() === 429) reject("AUTH_RATE_LIMITED");
    if (!res?.ok()) reject("AUTH_INTERRUPTED");
    await check(path);
  };
  try {
    let active = false;
    if (storageStateJson) {
      await navigate(profile.dashboard);
      active = await page.locator(profile.authenticated).isVisible();
      if (!active && !(await page.locator(profile.expired).isVisible())) reject("PORTAL_UI_CHANGED");
    }
    if (!active) {
      await status("LOGGING_IN");
      await navigate(profile.login);
      const creds = await ctx.transport.getAccountSecrets(companyId, portal, ctx.workerId);
      if (!creds) reject("CREDENTIALS_MISSING");
      await page.locator(requireSelector(selectors, "loginUsername")).fill(creds.username);
      await page.locator(requireSelector(selectors, "loginPassword")).fill(creds.password);
      await check(profile.login);
      await page.locator(requireSelector(selectors, "loginSubmit")).click();
      await check(profile.challenge);
      const channel = page.locator(profile.sms);
      const sms = (await channel.isVisible()) && (await channel.isEnabled());
      const selected = sms ? channel : page.locator(profile.email);
      if (!(await selected.isVisible()) || !(await selected.isEnabled()))
        reject("HUMAN_VERIFICATION_REQUIRED");
      await selected.check();
      const suffix = await selected.getAttribute("data-masked-suffix");
      const destination = sms
        ? "SMS" + (suffix && /^\d{2}$/.test(suffix) ? " ***" + suffix : "")
        : "Email";
      await check(profile.challenge);
      // One send per attempt. Start the local deadline before the click.
      pending = await markJobWaitingOtp(ctx, job.id, destination);
      const deadline = Date.now() + 180000;
      await page.locator(profile.send).click();
      await check(profile.challenge);
      const input = page.locator(requireSelector(selectors, "otpInput"));
      await input.waitFor({ state: "visible" });
      await notifyLoginOtpRequired(ctx, job, account.legalNameEn);
      const end = Math.min(deadline, Date.parse(pending.expiresAt));
      const code = await waitForLoginOtp(ctx, companyId, portal, end - Date.now(), 1000, pending);
      if (!code || Date.now() >= end) reject("PORTAL_LOGIN_OTP_TIMEOUT");
      await check(profile.challenge);
      await input.fill(code);
      await page.locator(requireSelector(selectors, "otpSubmit")).click();
      if (await page.locator(profile.rejected).isVisible()) reject("PORTAL_LOGIN_OTP_INVALID");
      await check(profile.dashboard);
      if (!(await page.locator(profile.authenticated).isVisible())) reject("PORTAL_SESSION_EXPIRED");
      await ctx.transport.putSession(
        companyId,
        portal,
        await saveContextStorage(context),
        ctx.workerId,
      );
    }
    await status("ACTIVE");
    success = true;
    return { ok: true, context, page, recovered: !active };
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
