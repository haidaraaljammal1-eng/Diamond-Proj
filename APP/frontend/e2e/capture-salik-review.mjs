import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { chromium } from "@playwright/test";
import { salikPanelFixture } from "../src/modules/tars-session/salik-panel.fixture.test.ts";

const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3100";
const email = process.env.PLAYWRIGHT_LOGIN_EMAIL ?? "admin@diamond.test";
const password = process.env.PLAYWRIGHT_LOGIN_PASSWORD ?? "Diamond123!";
const galleryRoot = path.join(process.cwd(), "e2e/.salik-gallery-out");
const outDir = path.join(galleryRoot, "review");

function log(message) {
  console.log(`[capture] ${message}`);
}

async function login(page) {
  log("goto login");
  await page.goto(`${baseURL}/en/login`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  if (!page.url().includes("/login")) {
    log(`already in ${page.url()}`);
    return;
  }
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: /login|sign in|دخول/i }).click();
  await page.waitForURL((url) => !url.pathname.includes("/login"), { timeout: 60_000 });
  log(`logged in ${page.url()}`);
}

const browser = await chromium.launch();
await rm(galleryRoot, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });
const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 1600 } });
const page = await context.newPage();
page.setDefaultTimeout(20_000);
await page.addInitScript(() => {
  window.localStorage.removeItem("diamond.salik.presentation.v1");
});
await login(page);
await page.route(/integrations\/tars\/salik\/?(\?.*)?$/, async (route) => {
  await route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ data: salikPanelFixture }),
  });
});

async function open(locale, company, feed) {
  log(`open ${locale} ${company} ${feed}`);
  await page.goto(`${baseURL}/${locale}/integrations/tars`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.getByTestId("salik-panel").waitFor({ timeout: 60_000 });
  await page.getByTestId(`salik-company-${company}`).click();
  await page.getByTestId(`salik-feed-${feed}`).click();
}

async function shot(name) {
  log(`shot ${name}`);
  await page.getByTestId("salik-panel").screenshot({
    path: path.join(outDir, `${name}.png`),
    timeout: 30_000,
  });
}

const shots = [
  ["en", "ELITE", "pending", 1440, 1600, "en-desktop-elite-pending"],
  ["en", "ELITE", "parking", 1440, 1600, "en-desktop-elite-parking"],
  ["ar", "ELITE", "pending", 1440, 1600, "ar-desktop-elite-pending"],
  ["ar", "ELITE", "parking", 1440, 1600, "ar-desktop-elite-parking"],
  ["en", "UNIQUE", "trips", 1440, 1200, "en-desktop-unique-trips"],
  ["en", "ELITE", "violations", 1440, 1200, "en-desktop-elite-violations"],
  ["en", "ELITE", "pending", 360, 1800, "en-360-elite-pending"],
  ["en", "ELITE", "pending", 390, 1800, "en-390-elite-pending"],
  ["ar", "ELITE", "pending", 390, 1800, "ar-390-elite-pending"],
  ["en", "ELITE", "parking", 768, 1800, "en-768-elite-parking"],
  ["en", "ELITE", "parking", 1024, 1600, "en-1024-elite-parking"],
  ["en", "ELITE", "parking", 1366, 1600, "en-1366-elite-parking"],
  ["en", "ELITE", "parking", 1920, 1400, "en-1920-elite-parking"],
  ["ar", "UNIQUE", "pending", 1366, 1600, "ar-1366-unique-pending"],
];

for (const [locale, company, feed, width, height, name] of shots) {
  await page.setViewportSize({ width, height });
  await open(locale, company, feed);
  await shot(name);
}

await page.setViewportSize({ width: 1366, height: 1600 });
await open("en", "ELITE", "parking");
await page.getByText("Filters").click();
await page.getByTestId("salik-columns").click();
await shot("en-desktop-filters-columns");
await page.keyboard.press("Escape");
await page.getByTestId("salik-row").first().getByRole("button").click();
await shot("en-desktop-parking-details");
await page.getByTestId("salik-next").click();
await shot("en-desktop-parking-page2");

await page.setViewportSize({ width: 390, height: 1800 });
await open("en", "ELITE", "parking");
await page.getByTestId("salik-txn-card").first().locator("summary").click();
await shot("en-390-parking-details");
await page.getByTestId("salik-next").click();
await shot("en-390-parking-page2");

await page.setViewportSize({ width: 360, height: 1800 });
await open("en", "ELITE", "pending");
for (let step = 0; step < 25; step += 1) {
  await page.getByTestId("salik-next").click();
}
await shot("en-360-elite-pending-last");

await browser.close();
console.log("captured");
