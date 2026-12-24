/**
 * Phase 10.2 gallery capture — deterministic mocks + DOM readiness per scenario.
 * Usage: PLAYWRIGHT_BASE_URL=http://localhost:3100 node e2e/capture-phase10-gallery.mjs
 */
import { mkdir, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { chromium, expect } from "@playwright/test";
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

const mock = { salik: fullOk, sessions: [] };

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

const sessionsFull = [
  session({
    companyId: 1,
    companyCode: "ELITE",
    portal: "TARS",
    sessionStatus: "ACTIVE",
    lastLoginAt: "2026-12-19T08:00:00.000Z",
    sessionExpiresAt: "2026-12-19T18:00:00.000Z",
  }),
  session({ companyId: 1, companyCode: "ELITE", portal: "SALIK" }),
  session({ companyId: 2, companyCode: "UNIQUE", portal: "TARS", sessionStatus: "LOGGED_OUT" }),
  session({ companyId: 2, companyCode: "UNIQUE", portal: "SALIK" }),
];

async function login(page, context) {
  await page.goto(`${baseURL}/en/login`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  if (!page.url().includes("/login")) return;
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: /login|sign in|دخول/i }).click();
  await page.waitForURL((url) => !url.pathname.includes("/login"), {
    timeout: 120_000,
    waitUntil: "domcontentloaded",
  });
  await context.storageState({ path: storageStatePath });
}

async function waitSalikReady(page) {
  await expect(page.getByTestId("salik-loading")).toHaveCount(0, { timeout: 90_000 });
  await expect(page.getByTestId("salik-panel")).toBeVisible({ timeout: 90_000 });
  await expect(page.getByTestId("salik-panel")).not.toHaveAttribute("aria-busy", "true", {
    timeout: 90_000,
  });
}

async function gotoIntegrations(page, locale) {
  await page.goto(`${baseURL}/${locale}/integrations/tars`, {
    waitUntil: "domcontentloaded",
    timeout: 120_000,
  });
  if (page.url().includes("/login")) throw new Error("Auth required — seed e2e/.auth/salik-monitor.json");
  await page.getByTestId("integrations-workspace").waitFor({ timeout: 90_000 });
}

async function reloadSalik(page) {
  const salikDone = page.waitForResponse(
    (res) => res.url().includes("/integrations/tars/salik") && res.status() === 200,
    { timeout: 90_000 },
  );
  const sessionsDone = page.waitForResponse(
    (res) => res.url().includes("/integrations/tars/sessions") && res.status() === 200,
    { timeout: 90_000 },
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await Promise.all([salikDone, sessionsDone]);
  await waitSalikReady(page);
}

async function applyScenario(page, { salik, sessions }) {
  mock.salik = salik;
  mock.sessions = sessions;
  await reloadSalik(page);
}

async function shotWorkspace(page, file, { fullPage = false } = {}) {
  const root = page.getByTestId("integrations-workspace");
  await root.waitFor({ state: "visible" });
  await root.screenshot({ path: path.join(outDir, `${file}.png`) });
  if (fullPage) {
    await page.screenshot({ path: path.join(outDir, `${file}-fullpage.png`), fullPage: true });
  }
}

await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });
await mkdir(path.dirname(storageStatePath), { recursive: true });

const browser = await chromium.launch();
const context = await browser.newContext({
  storageState: existsSync(storageStatePath) ? storageStatePath : undefined,
});
const page = await context.newPage();

await page.addInitScript(() => {
  const style = document.createElement("style");
  style.textContent =
    "nextjs-portal,[data-nextjs-toast],#__next-build-watcher{display:none!important}";
  document.documentElement.appendChild(style);
  window.localStorage.removeItem("diamond.salik.presentation.v1");
});

await page.route(/integrations\/tars\/salik\/?(\?.*)?$/, async (route) => {
  await route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ data: mock.salik }),
  });
});
await page.route(/integrations\/tars\/sessions\/?(\?.*)?$/, async (route) => {
  const rows = mock.sessions.map((row) =>
    row.sessionStatus === "WAITING_OTP"
      ? {
          ...row,
          challengeId: row.challengeId ?? "chal-gallery",
          maskedDestination: row.maskedDestination ?? "****1234",
          loginOtpExpiresAt: new Date(Date.now() + 600_000).toISOString(),
        }
      : row,
  );
  await route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ data: rows }),
  });
});

if (!existsSync(storageStatePath)) {
  await login(page, context);
}

mock.sessions = sessionsFull;

// --- Shell widths (no OTP) ---
const shells = [
  ["en", 1366, 768],
  ["en", 1440, 900],
  ["en", 1440, 900],
  ["ar", 1366, 768],
  ["ar", 1440, 900],
  ["en", 360, 740],
  ["en", 390, 844],
  ["ar", 360, 740],
  ["ar", 390, 844],
];

mock.salik = fullOk;
await gotoIntegrations(page, "en");
await waitSalikReady(page);

for (const [locale, width, height] of shells) {
  await page.setViewportSize({ width, height });
  if (locale !== "en" || width !== 1366) {
    await gotoIntegrations(page, locale);
    await waitSalikReady(page);
  }
  await expect(page.getByTestId("salik-range")).toContainText("256", { timeout: 60_000 });
  const tag = `${locale}-${width}x${height}-sync-ok`;
  await shotWorkspace(page, tag);
  if (width >= 1366) await shotWorkspace(page, `${tag}-workspace`, { fullPage: true });
}

// --- Salik scenarios ---
await page.setViewportSize({ width: 1440, height: 900 });

await applyScenario(page, { salik: fullOk, sessions: sessionsFull });
await expect(page.getByTestId("salik-range")).toContainText("256");
await shotWorkspace(page, "en-1440-sync-full");

await applyScenario(page, { salik: partialPhase8, sessions: sessionsFull });
await expect(page.getByTestId("salik-balance")).toContainText(/1[,.]?055/);
await expect(page.getByTestId("salik-feed-pending")).toContainText("—");
await shotWorkspace(page, "en-1440-partial-phase8");

await applyScenario(page, { salik: partialWithTx, sessions: sessionsFull });
await expect(page.getByTestId("salik-row").first()).toBeVisible();
await expect(page.getByTestId("salik-partial")).toBeVisible();
await shotWorkspace(page, "en-1440-partial-with-tx");

await applyScenario(page, { salik: staleUnique, sessions: sessionsFull });
await page.getByTestId("salik-company-UNIQUE").click();
await expect(page.getByTestId("salik-stale")).toBeVisible();
await shotWorkspace(page, "en-1440-stale-unique");

await applyScenario(page, { salik: verifiedEmpty, sessions: sessionsFull });
await expect(page.getByTestId("salik-empty")).toBeVisible();
await expect(page.getByTestId("salik-balance")).toContainText("0.00");
await shotWorkspace(page, "en-1440-verified-empty");

await applyScenario(page, { salik: failedSync, sessions: sessionsFull });
await expect(page.getByTestId("salik-failed")).toBeVisible();
await expect(page.getByTestId("salik-row").first()).toBeVisible();
await shotWorkspace(page, "en-1440-failed-sync");

// --- Transactions / tooling ---
await applyScenario(page, { salik: fullOk, sessions: sessionsFull });
await page.getByTestId("salik-feed-parking").click();
await expect(page.getByTestId("salik-row").first()).toBeVisible();
await page.getByTestId("salik-row").first().locator("button").first().click();
await expect(page.getByTestId("salik-row-details")).toBeVisible();
await shotWorkspace(page, "en-1440-parking-expanded");

await page.getByTestId("salik-feed-trips").click();
await expect(page.getByTestId("salik-row").first()).toBeVisible();
await shotWorkspace(page, "en-1440-trips-history");

await page.getByTestId("salik-feed-pending").click();
await expect(page.getByTestId("salik-row").first()).toBeVisible();
await shotWorkspace(page, "en-1440-pending-deadlines");

await page.getByTestId("salik-columns").click();
await expect(page.getByTestId("salik-column-menu")).toBeVisible();
await shotWorkspace(page, "en-1440-columns");

await page.getByTestId("salik-search").fill("AB 123");
await page.getByTestId("data-search-submit").click();
await expect(page.getByTestId("salik-row")).not.toHaveCount(0);
await shotWorkspace(page, "en-1440-filters");

await page.getByTestId("salik-page-size").evaluate((el) => {
  el.value = "3";
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
});
await page.getByTestId("salik-next").click();
await expect(page.getByTestId("salik-range")).toContainText(/11/);
await shotWorkspace(page, "en-1440-pagination");

await page.setViewportSize({ width: 390, height: 844 });
await expect(page.getByTestId("salik-txn-card").first()).toBeVisible();
await shotWorkspace(page, "en-390-mobile-cards", { fullPage: true });

// --- TARS ---
await page.setViewportSize({ width: 1440, height: 900 });
mock.salik = fullOk;
mock.sessions = sessionsFull;
await gotoIntegrations(page, "en");
await waitSalikReady(page);
await page.getByTestId("workspace-tab-tars").click();
await expect(page.getByTestId("tars-workspace")).toBeVisible();
await expect(page.getByTestId("tars-authenticated")).toBeVisible();
await shotWorkspace(page, "en-1440-tars-elite");

mock.sessions = [
  session({ companyId: 1, companyCode: "ELITE", portal: "TARS", sessionStatus: "LOGGED_OUT" }),
  session({ companyId: 1, companyCode: "ELITE", portal: "SALIK" }),
  session({ companyId: 2, companyCode: "UNIQUE", portal: "TARS", sessionStatus: "LOGGED_OUT" }),
  session({ companyId: 2, companyCode: "UNIQUE", portal: "SALIK" }),
];
await reloadSalik(page);
await page.getByTestId("workspace-tab-tars").click();
await expect(page.getByTestId("tars-auth-required")).toBeVisible();
await shotWorkspace(page, "en-1440-tars-disconnected");

mock.sessions = [
  ...sessionsFull.filter((r) => !(r.companyCode === "UNIQUE" && r.portal === "TARS")),
  session({
    companyId: 2,
    companyCode: "UNIQUE",
    portal: "TARS",
    sessionStatus: "WAITING_OTP",
    challengeId: "chal-gallery",
    maskedDestination: "****1234",
    dryRun: false,
  }),
];
await reloadSalik(page);
await page.getByTestId("workspace-tab-tars").click();
await page.getByTestId("salik-company-UNIQUE").click();
await expect(page.getByTestId("tars-otp-card").first()).toBeVisible();
await shotWorkspace(page, "en-1440-tars-unique-otp");

mock.sessions = [
  session({
    companyId: 1,
    companyCode: "ELITE",
    portal: "TARS",
    sessionStatus: "ERROR",
    lastFailureCode: "PORTAL_LOGIN_FAILED",
  }),
  session({ companyId: 1, companyCode: "ELITE", portal: "SALIK" }),
];
await reloadSalik(page);
await page.getByTestId("workspace-tab-tars").click();
await expect(page.getByTestId("tars-login-failure")).toBeVisible();
await shotWorkspace(page, "en-1440-tars-login-failure");

mock.sessions = [
  session({
    companyId: 1,
    companyCode: "ELITE",
    portal: "TARS",
    sessionStatus: "ERROR",
    lastFailureCode: "EGRESS_BLOCKED",
  }),
  session({ companyId: 1, companyCode: "ELITE", portal: "SALIK" }),
];
await reloadSalik(page);
await page.getByTestId("workspace-tab-tars").click();
await expect(page.getByTestId("tars-egress-failure")).toBeVisible();
await shotWorkspace(page, "en-1440-tars-egress-failure");

// --- Settings drawers ---
mock.sessions = sessionsFull;
await applyScenario(page, { salik: fullOk, sessions: sessionsFull });
await page.getByTestId("workspace-settings").click();
await expect(page.getByTestId("account-settings-drawer")).toBeVisible();
await page.getByTestId("account-settings-drawer").screenshot({
  path: path.join(outDir, "en-1440-settings-drawer.png"),
});
await page.keyboard.press("Escape");

await gotoIntegrations(page, "ar");
await waitSalikReady(page);
await page.getByTestId("workspace-settings").click();
await expect(page.getByTestId("account-settings-drawer")).toBeVisible();
await page.getByTestId("account-settings-drawer").screenshot({
  path: path.join(outDir, "ar-1440-settings-drawer.png"),
});

await browser.close();
const count = (await import("node:fs/promises")).readdir(outDir).then((f) => f.filter((n) => n.endsWith(".png")).length);
console.log(`captured ${outDir} (${await count} png)`);