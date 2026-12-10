import type { TarsPortalJob } from "@prisma/client";
import { getCompanyPortalContext, saveContextStorage } from "src/tars-worker/browser/context-manager";
import { captureEvidence } from "src/tars-worker/browser/evidence";
import { humanPause } from "src/tars-worker/browser/pacing";
import type { PortalFlowContext } from "src/tars-worker/flows/flow-context";
import { createLoginOtpSource } from "src/tars-worker/login-otp-source";
import { loadSalikSelectors, loadTarsSelectors, requireSelector } from "src/tars-worker/selectors/load";
import { TarsPortalErrorCode } from "src/modules/integrations/tars-portal/tars-portal.errors";
import { resolvePortalBaseUrl } from "src/modules/integrations/tars-portal/portal-base-url";
import { notifyTarsLoginOtpRequired } from "src/modules/integrations/tars-portal/portal-login-notify";
import { createPortalJobQueue } from "src/modules/integrations/tars-portal/portal-job.queue";
import { createPortalAccountService } from "src/modules/integrations/tars-portal/portal-account.service";
import { clearLoginOtp } from "src/modules/integrations/tars-portal/portal-login-otp";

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
  if (!ctx.prisma) {
    return { result: {}, errorCode: "NETWORK_ERROR" };
  }
  const prisma = ctx.prisma;
  const accounts = createPortalAccountService(prisma);
  const queue = createPortalJobQueue(prisma);
  const account = await accounts.getAccount(job.companyId, job.portal);
  if (!account?.enabled) return { result: {}, errorCode: "SELECTOR_NOT_CONFIGURED" };
  if (account.dryRun) return { result: { dryRun: true }, errorCode: TarsPortalErrorCode.TARS_DRY_RUN };

  const company = await prisma.operatingCompany.findUniqueOrThrow({
    where: { id: job.companyId },
    select: { code: true, legalNameEn: true },
  });
  const payload = (job.payload ?? {}) as { portalBaseUrl?: string };
  const baseUrl = resolvePortalBaseUrl(company.code, payload.portalBaseUrl);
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
    await accounts.setSessionStatus(job.companyId, job.portal, { sessionStatus: "LOGGING_IN" });
  } catch {
    await page.close();
    return { result: {}, errorCode: "NETWORK_ERROR" };
  }

  try {
    await humanPause();
    if (account.sessionStatus === "ACTIVE" && storageStateJson) {
      if (await sessionActiveOnPortal(page, baseUrl)) {
        await accounts.setSessionStatus(job.companyId, job.portal, {
          sessionStatus: "ACTIVE",
          lastFailureCode: null,
          lastLoginAt: new Date(),
        });
        return { result: { session: "active", reused: true } };
      }
    }

    const creds = await ctx.transport.getAccountSecrets(job.companyId, job.portal, ctx.workerId);
    if (!creds) {
      await accounts.setSessionStatus(job.companyId, job.portal, {
        sessionStatus: "ERROR",
        lastFailureCode: "CREDENTIALS_MISSING",
      });
      return { result: {}, errorCode: "SELECTOR_NOT_CONFIGURED" };
    }

    await page.goto(baseUrl, { waitUntil: "domcontentloaded", timeout: 20_000 });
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
    await accounts.setSessionStatus(job.companyId, job.portal, { sessionStatus: "WAITING_OTP" });
    await queue.markWaitingOtp(job.id, ctx.workerId);
    await notifyTarsLoginOtpRequired(prisma, ctx.notify, {
      companyId: job.companyId,
      portal: job.portal,
      jobId: job.id,
      companyName: company.legalNameEn,
    });

    const otpSource = ctx.otpSource ?? createLoginOtpSource(prisma);
    const code = await otpSource.waitForCode({
      companyId: job.companyId,
      portal: job.portal,
      timeoutMs: OTP_WAIT_MS,
      pollIntervalMs: OTP_POLL_MS,
    });
    if (!code) {
      await clearLoginOtp(prisma, job.companyId, job.portal).catch(() => undefined);
      await accounts.setSessionStatus(job.companyId, job.portal, {
        sessionStatus: "LOGGED_OUT",
        lastFailureCode: TarsPortalErrorCode.PORTAL_LOGIN_OTP_TIMEOUT,
      });
      const evidence = await captureEvidence(page, `${job.id}-login-otp-timeout-${job.attempt}`);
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
        await clearLoginOtp(prisma, job.companyId, job.portal).catch(() => undefined);
      }
    }

    if (!(await sessionActiveOnPortal(page, baseUrl))) {
      const evidence = await captureEvidence(page, `${job.id}-login-ui-${job.attempt}`);
      await accounts.setSessionStatus(job.companyId, job.portal, {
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
    await accounts.setSessionStatus(job.companyId, job.portal, {
      sessionStatus: "ACTIVE",
      lastFailureCode: null,
      lastLoginAt: new Date(),
      sessionExpiresAt: new Date(Date.now() + 12 * 60 * 60_000),
    });
    const evidence = await captureEvidence(page, `${job.id}-login-ok-${job.attempt}`);
    return { result: { session: "active" }, evidenceKey: evidence.evidenceKey };
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    const terminal = message.includes("SELECTOR_NOT_CONFIGURED");
    await accounts.setSessionStatus(job.companyId, job.portal, {
      sessionStatus: "ERROR",
      lastFailureCode: terminal ? "SELECTOR_NOT_CONFIGURED" : "NETWORK_ERROR",
    }).catch(() => undefined);
    return { result: {}, errorCode: terminal ? "SELECTOR_NOT_CONFIGURED" : "NETWORK_ERROR" };
  } finally {
    await page.close();
  }
}