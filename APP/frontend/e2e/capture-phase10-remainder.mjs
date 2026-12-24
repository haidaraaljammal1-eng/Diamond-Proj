import { mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import {
  failedSync,
  fullOk,
  staleUnique,
  verifiedEmpty,
} from "./salik-gallery-fixtures.mjs";

const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3100";
const outDir = path.join(process.cwd(), "e2e/.phase10-gallery-out");
const storageStatePath = path.join(process.cwd(), "e2e/.auth/salik-monitor.json");

function session(partial) {
  return {
    companyName: partial.companyCode === "UNIQUE" ? "Unique Fleet" : "Elite Fleet",
    sessionStatus: "LOGGED_OUT",
    sessionExpiresAt: null,
    lastLoginAt: null,
    lastFailureCode: null,
    enabled: true,
    dryRun: true,
    credentialsConfigured: true,
    loginUsername: "office-user",
    passwordHint: null,
    loginOtpExpiresAt: null,
    activeLoginJobId: null,
    ...partial,
  };
}

let salikPayload = fullOk;
let sessionPayload = [
  session({ companyId: 1, companyCode: "ELITE", portal: "TARS", sessionStatus: "ACTIVE", lastLoginAt: "2026-12-19T08:00:00.000Z", sessionExpiresAt: "2026-12-19T18:00:00.000Z" }),
  session({ companyId: 1, companyCode: "ELITE", portal: "SALIK" }),
  session({ companyId: 2, companyCode: "UNIQUE", portal: "TARS", sessionStatus: "LOGGED_OUT" }),
  session({ companyId: 2, companyCode: "UNIQUE", portal: "SALIK" }),
];

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  storageState: existsSync(storageStatePath) ? storageStatePath : undefined,
});
const page = await context.newPage();
await mkdir(outDir, { recursive: true });

await page.route(/integrations\/tars\/salik\/?(\?.*)?$/, async (route) => {
  await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: salikPayload }) });
});
await page.route(/integrations\/tars\/sessions\/?(\?.*)?$/, async (route) => {
  const rows = sessionPayload.map((row) =>
    row.sessionStatus === "WAITING_OTP"
      ? { ...row, loginOtpExpiresAt: new Date(Date.now() + 600_000).toISOString(), challengeId: "chal-review", maskedDestination: "****1234" }
      : row,
  );
  await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: rows }) });
});

async function openSalik(locale) {
  await page.goto(`${baseURL}/${locale}/integrations/tars`, { waitUntil: "domcontentloaded", timeout: 90_000 });
  await page.getByTestId("salik-panel").waitFor({ timeout: 90_000 });
}

async function shot(name, fullPage = true) {
  await page.screenshot({ path: path.join(outDir, `${name}.png`), fullPage, timeout: 120_000 });
}

salikPayload = staleUnique;
await openSalik("en");
await shot("en-1440-stale-unique");

salikPayload = verifiedEmpty;
await openSalik("en");
await shot("en-1440-verified-empty");

salikPayload = failedSync;
await openSalik("en");
await shot("en-1440-failed-sync");

salikPayload = fullOk;
sessionPayload = [
  session({ companyId: 1, companyCode: "ELITE", portal: "TARS", sessionStatus: "ACTIVE", lastLoginAt: "2026-12-19T08:00:00.000Z", sessionExpiresAt: "2026-12-19T18:00:00.000Z" }),
  session({ companyId: 1, companyCode: "ELITE", portal: "SALIK" }),
  session({ companyId: 2, companyCode: "UNIQUE", portal: "TARS", sessionStatus: "LOGGED_OUT" }),
  session({ companyId: 2, companyCode: "UNIQUE", portal: "SALIK" }),
];
await openSalik("en");
await page.getByTestId("workspace-tab-tars").click();
await page.getByTestId("tars-workspace").waitFor({ timeout: 90_000 });
await page.getByTestId("salik-company-ELITE").click();
await page.getByTestId("workspace-tab-tars").click();
await page.getByText(/TARS login succeeded|تم تسجيل الدخول/i).waitFor({ timeout: 90_000 });
await shot("en-1440-tars-elite", false);

sessionPayload = [session({ companyId: 1, companyCode: "ELITE", portal: "TARS", sessionStatus: "LOGGED_OUT" }), session({ companyId: 1, companyCode: "ELITE", portal: "SALIK" })];
await page.reload();
await page.getByTestId("workspace-tab-tars").click();
await page.getByTestId("tars-auth-required").waitFor();
await shot("en-1440-tars-disconnected", false);

sessionPayload = [
  session({ companyId: 1, companyCode: "ELITE", portal: "TARS", sessionStatus: "ACTIVE", lastLoginAt: "2026-12-19T08:00:00.000Z" }),
  session({ companyId: 1, companyCode: "ELITE", portal: "SALIK" }),
  session({ companyId: 2, companyCode: "UNIQUE", portal: "TARS", sessionStatus: "WAITING_OTP", challengeId: "chal-review", maskedDestination: "****1234", dryRun: false }),
  session({ companyId: 2, companyCode: "UNIQUE", portal: "SALIK" }),
];
await page.reload();
await page.getByTestId("workspace-tab-tars").click();
await page.getByTestId("tars-otp-card").first().waitFor();
await shot("en-1440-tars-unique-otp", false);

sessionPayload = [session({ companyId: 1, companyCode: "ELITE", portal: "TARS", sessionStatus: "ERROR", lastFailureCode: "PORTAL_LOGIN_FAILED" }), session({ companyId: 1, companyCode: "ELITE", portal: "SALIK" })];
await page.reload();
await page.getByTestId("workspace-tab-tars").click();
await page.getByTestId("tars-login-failure").waitFor();
await shot("en-1440-tars-login-failure", false);

sessionPayload = [session({ companyId: 1, companyCode: "ELITE", portal: "TARS", sessionStatus: "ERROR", lastFailureCode: "EGRESS_BLOCKED" }), session({ companyId: 1, companyCode: "ELITE", portal: "SALIK" })];
await page.reload();
await page.getByTestId("workspace-tab-tars").click();
await page.getByTestId("tars-egress-failure").waitFor();
await shot("en-1440-tars-egress-failure", false);

sessionPayload = [
  session({ companyId: 1, companyCode: "ELITE", portal: "TARS", sessionStatus: "ACTIVE", lastLoginAt: "2026-12-19T08:00:00.000Z" }),
  session({ companyId: 1, companyCode: "ELITE", portal: "SALIK" }),
  session({ companyId: 2, companyCode: "UNIQUE", portal: "TARS" }),
  session({ companyId: 2, companyCode: "UNIQUE", portal: "SALIK" }),
];
await openSalik("en");
await page.getByTestId("workspace-settings").click();
await page.getByTestId("account-settings-drawer").waitFor();
await shot("en-1440-settings-drawer", false);

await openSalik("ar");
await page.getByTestId("workspace-settings").click();
await page.getByTestId("account-settings-drawer").waitFor();
await shot("ar-1440-settings-drawer", false);

await page.setViewportSize({ width: 390, height: 900 });
await openSalik("en");
await shot("en-390-mobile-cards", false);

await browser.close();
console.log("remainder captured");