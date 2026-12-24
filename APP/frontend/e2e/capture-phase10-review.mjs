import { mkdir, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { salikPanelFixture } from "../src/modules/tars-session/salik-panel.fixture.test.ts";

const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3100";
const email = process.env.PLAYWRIGHT_LOGIN_EMAIL ?? "admin@diamond.test";
const password = process.env.PLAYWRIGHT_LOGIN_PASSWORD ?? "Diamond123!";
const outDir = path.join(process.cwd(), "e2e/.phase10-gallery-out");
const storageStatePath = path.join(process.cwd(), "e2e/.auth/salik-monitor.json");

const sessions = [
  {
    companyId: 1,
    companyCode: "ELITE",
    companyName: "Elite Fleet",
    portal: "TARS",
    sessionStatus: "ACTIVE",
    sessionExpiresAt: "2026-12-19T18:00:00.000Z",
    lastLoginAt: "2026-12-19T08:00:00.000Z",
    lastFailureCode: null,
    enabled: true,
    dryRun: true,
    credentialsConfigured: true,
    loginUsername: "office-user",
    passwordHint: null,
    loginOtpExpiresAt: null,
    activeLoginJobId: null,
  },
  {
    companyId: 1,
    companyCode: "ELITE",
    companyName: "Elite Fleet",
    portal: "SALIK",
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
  },
  {
    companyId: 2,
    companyCode: "UNIQUE",
    companyName: "Unique Fleet",
    portal: "TARS",
    sessionStatus: "WAITING_OTP",
    sessionExpiresAt: null,
    lastLoginAt: null,
    lastFailureCode: null,
    enabled: true,
    dryRun: false,
    credentialsConfigured: true,
    loginUsername: "office-user",
    passwordHint: null,
    challengeId: "chal-review",
    maskedDestination: "****1234",
    loginOtpExpiresAt: null,
    activeLoginJobId: null,
  },
  {
    companyId: 2,
    companyCode: "UNIQUE",
    companyName: "Unique Fleet",
    portal: "SALIK",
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
  },
];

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
  viewport: { width: 1440, height: 1100 },
  storageState: existsSync(storageStatePath) ? storageStatePath : undefined,
});
const page = await context.newPage();
await page.addInitScript(() => {
  window.localStorage.removeItem("diamond.salik.presentation.v1");
});
if (!existsSync(storageStatePath)) {
  await login(page);
  await context.storageState({ path: storageStatePath });
} else {
  await page.goto(`${baseURL}/en/integrations/tars`, {
    waitUntil: "domcontentloaded",
    timeout: 120_000,
  });
  if (page.url().includes("/login")) {
    await login(page);
    await context.storageState({ path: storageStatePath });
  }
}
await page.route(/integrations\/tars\/salik\/?(\?.*)?$/, async (route) => {
  await route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ data: salikPanelFixture }),
  });
});
await page.route(/integrations\/tars\/sessions\/?(\?.*)?$/, async (route) => {
  const rows = sessions.map((row) =>
    row.sessionStatus === "WAITING_OTP"
      ? { ...row, loginOtpExpiresAt: new Date(Date.now() + 180_000).toISOString() }
      : row,
  );
  await route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ data: rows }),
  });
});

async function open(locale) {
  await page.goto(`${baseURL}/${locale}/integrations/tars`, {
    waitUntil: "domcontentloaded",
    timeout: 60_000,
  });
  await page.getByTestId("salik-company-ELITE").waitFor({ timeout: 60_000 });
  await page.getByTestId("salik-range").waitFor({ timeout: 60_000 });
  await page.getByText(/Enter portal login OTP|أدخل رمز OTP/i).first().waitFor({ timeout: 60_000 });
}

async function shot(name, fullPage = true) {
  await page.screenshot({ path: path.join(outDir, `${name}.png`), fullPage });
}

const widths = [360, 390, 768, 1024, 1366, 1440, 1920];
for (const locale of ["en", "ar"]) {
  for (const width of widths) {
    await page.setViewportSize({ width, height: width < 768 ? 1600 : 1100 });
    await open(locale);
    await shot(`${locale}-${width}-salik-shell`);
  }
}

await page.setViewportSize({ width: 1440, height: 1100 });
await open("en");
await page.getByTestId("workspace-tab-tars").click();
await page.getByTestId("tars-authenticated").waitFor({ timeout: 60_000 });
await shot("en-1440-tars-elite");
await page.getByTestId("salik-company-UNIQUE").click();
await page.getByTestId("tars-auth-required").waitFor({ timeout: 60_000 });
await shot("en-1440-tars-unique-otp");
await page.getByTestId("salik-company-ELITE").click();
await page.getByTestId("workspace-tab-salik").click();
await page.getByTestId("salik-range").waitFor();
await page.getByTestId("workspace-settings").click();
await page.getByTestId("account-settings-drawer").waitFor();
await shot("en-1440-settings-drawer", false);

await page.setViewportSize({ width: 390, height: 1600 });
await open("ar");
await page.getByTestId("workspace-tab-tars").click();
await page.getByTestId("tars-authenticated").waitFor({ timeout: 60_000 });
await shot("ar-390-tars");

await browser.close();
console.log(`captured ${outDir}`);
