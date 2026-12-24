import { mkdir, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import {
  failedSync,
  fullOk,
  partialPhase8,
  partialWithTx,
  staleUnique,
  verifiedEmpty,
} from "./salik-gallery-fixtures.mjs";

const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3100";
const email = process.env.PLAYWRIGHT_LOGIN_EMAIL ?? "admin@diamond.test";
const password = process.env.PLAYWRIGHT_LOGIN_PASSWORD ?? "Diamond123!";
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

const sessionsNoOtp = [
  session({ companyId: 1, companyCode: "ELITE", portal: "TARS", sessionStatus: "ACTIVE", lastLoginAt: "2026-12-19T08:00:00.000Z", sessionExpiresAt: "2026-12-19T18:00:00.000Z" }),
  session({ companyId: 1, companyCode: "ELITE", portal: "SALIK" }),
  session({ companyId: 2, companyCode: "UNIQUE", portal: "TARS", sessionStatus: "LOGGED_OUT" }),
  session({ companyId: 2, companyCode: "UNIQUE", portal: "SALIK" }),
];

const sessionsOtp = [
  ...sessionsNoOtp.filter((row) => row.portal !== "TARS" || row.companyCode !== "UNIQUE"),
  session({
    companyId: 2,
    companyCode: "UNIQUE",
    portal: "TARS",
    sessionStatus: "WAITING_OTP",
    challengeId: "chal-review",
    maskedDestination: "****1234",
    dryRun: false,
  }),
];

const sessionsTarsDisconnected = [
  session({ companyId: 1, companyCode: "ELITE", portal: "TARS", sessionStatus: "LOGGED_OUT" }),
  session({ companyId: 1, companyCode: "ELITE", portal: "SALIK" }),
];

const sessionsTarsFailure = [
  session({
    companyId: 1,
    companyCode: "ELITE",
    portal: "TARS",
    sessionStatus: "ERROR",
    lastFailureCode: "PORTAL_LOGIN_FAILED",
  }),
  session({ companyId: 1, companyCode: "ELITE", portal: "SALIK" }),
];

const sessionsTarsEgress = [
  session({
    companyId: 1,
    companyCode: "ELITE",
    portal: "TARS",
    sessionStatus: "ERROR",
    lastFailureCode: "EGRESS_BLOCKED",
  }),
  session({ companyId: 1, companyCode: "ELITE", portal: "SALIK" }),
];

let salikPayload = fullOk;
let sessionPayload = sessionsNoOtp;

async function login(page) {
  await page.goto(`${baseURL}/en/login`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  if (!page.url().includes("/login")) return;
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: /login|sign in|دخول/i }).click();
  await page.waitForURL((url) => !url.pathname.includes("/login"), {
    timeout: 120_000,
    waitUntil: "domcontentloaded",
  });
}

await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });
await mkdir(path.dirname(storageStatePath), { recursive: true });

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  storageState: existsSync(storageStatePath) ? storageStatePath : undefined,
});
const page = await context.newPage();

await page.addInitScript(() => {
  window.localStorage.removeItem("diamond.salik.presentation.v1");
});

if (!existsSync(storageStatePath)) {
  await login(page);
  await context.storageState({ path: storageStatePath });
}

await page.route(/integrations\/tars\/salik\/?(\?.*)?$/, async (route) => {
  await route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ data: salikPayload }),
  });
});
await page.route(/integrations\/tars\/sessions\/?(\?.*)?$/, async (route) => {
  const rows = sessionPayload.map((row) =>
    row.sessionStatus === "WAITING_OTP"
      ? { ...row, loginOtpExpiresAt: new Date(Date.now() + 600_000).toISOString() }
      : row,
  );
  await route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ data: rows }),
  });
});

async function openSalik(locale) {
  await page.goto(`${baseURL}/${locale}/integrations/tars`, {
    waitUntil: "domcontentloaded",
    timeout: 60_000,
  });
  if (page.url().includes("/login")) {
    await login(page);
    await context.storageState({ path: storageStatePath });
    await page.goto(`${baseURL}/${locale}/integrations/tars`, {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });
  }
  await page.getByTestId("salik-panel").waitFor({ timeout: 90_000 });
  await page.getByTestId("salik-kpi-strip").waitFor({ timeout: 90_000 });
}

async function shot(name, { fullPage = true, viewport } = {}) {
  if (viewport) await page.setViewportSize(viewport);
  await page.screenshot({ path: path.join(outDir, `${name}.png`), fullPage, timeout: 120_000 });
}

salikPayload = fullOk;
sessionPayload = sessionsNoOtp;

const widths = [360, 390, 768, 1024, 1366, 1440, 1920];
for (const locale of ["en", "ar"]) {
  for (const width of widths) {
    const mobile = width < 768;
    await openSalik(locale);
    await shot(`${locale}-${width}-salik-shell`, {
      viewport: { width, height: mobile ? 900 : 900 },
      fullPage: !mobile,
    });
    if (width === 1440) {
      await shot(`${locale}-1440-salik-fullpage`, {
        fullPage: true,
        viewport: { width, height: 900 },
      });
      await shot(`${locale}-1440-salik-viewport`, {
        fullPage: false,
        viewport: { width, height: 900 },
      });
    }
  }
}

salikPayload = fullOk;
sessionPayload = sessionsNoOtp;
await page.setViewportSize({ width: 1440, height: 900 });
await openSalik("en");
await page.getByTestId("salik-feed-parking").click();
await page.getByTestId("salik-row").first().waitFor();
await page.getByTestId("salik-row").first().locator("button").first().click();
await shot("en-1440-parking-expanded");

await openSalik("en");
await page.getByTestId("salik-feed-trips").click();
await shot("en-1440-trips-history");
await page.getByTestId("salik-feed-pending").click();
await shot("en-1440-pending-deadlines");

await openSalik("en");
await page.getByTestId("salik-columns").click();
await shot("en-1440-columns");
await page.getByTestId("salik-search").fill("AB 123");
await page.getByTestId("data-search-submit").click();
await shot("en-1440-filters");
await page.getByTestId("salik-page-size").evaluate((el) => {
  el.value = "3";
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
});
await page.getByTestId("salik-next").click();
await shot("en-1440-pagination-last");

salikPayload = partialPhase8;
await openSalik("en");
await shot("en-1440-partial-phase8");

salikPayload = partialWithTx;
await openSalik("en");
await shot("en-1440-partial-with-tx");

salikPayload = staleUnique;
sessionPayload = sessionsNoOtp;
await openSalik("en");
await page.getByTestId("salik-company-UNIQUE").waitFor({ timeout: 60_000 });
await shot("en-1440-stale-unique");

salikPayload = verifiedEmpty;
await openSalik("en");
await shot("en-1440-verified-empty");

salikPayload = failedSync;
await openSalik("en");
await shot("en-1440-failed-sync");

salikPayload = fullOk;
sessionPayload = sessionsNoOtp;
await openSalik("en");
await page.getByTestId("workspace-tab-tars").click();
await page.getByTestId("tars-authenticated").waitFor();
await shot("en-1440-tars-elite");

sessionPayload = sessionsTarsDisconnected;
await page.reload();
await page.getByTestId("workspace-tab-tars").click();
await page.getByTestId("tars-auth-required").waitFor();
await shot("en-1440-tars-disconnected");

sessionPayload = sessionsOtp;
await page.reload();
await page.getByTestId("workspace-tab-tars").click();
await page.getByTestId("tars-otp-card").first().waitFor();
await shot("en-1440-tars-unique-otp");

sessionPayload = sessionsTarsFailure;
await page.reload();
await page.getByTestId("workspace-tab-tars").click();
await page.getByTestId("tars-login-failure").waitFor();
await shot("en-1440-tars-login-failure");

sessionPayload = sessionsTarsEgress;
await page.reload();
await page.getByTestId("workspace-tab-tars").click();
await page.getByTestId("tars-egress-failure").waitFor();
await shot("en-1440-tars-egress-failure");

sessionPayload = sessionsNoOtp;
await openSalik("en");
await page.getByTestId("workspace-settings").click();
await page.getByTestId("account-settings-drawer").waitFor();
await shot("en-1440-settings-drawer", { fullPage: false });

await openSalik("ar");
await page.getByTestId("workspace-settings").click();
await page.getByTestId("account-settings-drawer").waitFor();
await shot("ar-1440-settings-drawer", { fullPage: false });

await page.setViewportSize({ width: 390, height: 1500 });
await openSalik("en");
await shot("en-390-mobile-cards");

await browser.close();
console.log(`captured ${outDir}`);