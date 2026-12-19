import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { salikPanelFixture } from "../src/modules/tars-session/salik-panel.fixture.test";

const email = process.env.PLAYWRIGHT_LOGIN_EMAIL ?? "admin@diamond.test";
const password = process.env.PLAYWRIGHT_LOGIN_PASSWORD ?? "Diamond123!";
const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3100";
const apiBase = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001";
const storageStatePath = path.join(process.cwd(), "e2e/.auth/salik-monitor.json");

const feeds = ["pending", "parking", "violations", "trips"] as const;

async function login(page: Page, locale: "ar" | "en") {
  await page.goto(`/${locale}/login`);
  if (!page.url().includes("/login")) return;
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: /login|sign in|دخول/i }).click();
  await page.waitForURL((url) => !url.pathname.includes("/login"), { timeout: 60_000 });
}

async function mockSalik(page: Page, payload: unknown, fail = false) {
  const pattern = `**${apiBase.replace(/^https?:\/\//, "")}/integrations/tars/salik`;
  await page.route(pattern, async (route) => {
    if (fail) {
      await route.fulfill({ status: 503, contentType: "application/json", body: '{"error":"down"}' });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: payload }),
    });
  });
  await page.route(`${apiBase}/integrations/tars/salik`, async (route) => {
    if (fail) {
      await route.fulfill({ status: 503, contentType: "application/json", body: '{"error":"down"}' });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: payload }),
    });
  });
}

test.beforeAll(async ({ browser }) => {
  await mkdir(path.dirname(storageStatePath), { recursive: true });
  const context = await browser.newContext({ baseURL, storageState: undefined });
  const page = await context.newPage();
  await login(page, "en");
  await context.storageState({ path: storageStatePath });
  await context.close();
});

test.describe("Salik monitor visual", () => {
  test.use({ storageState: storageStatePath });

  for (const locale of ["ar", "en"] as const) {
    for (const company of ["ELITE", "UNIQUE"] as const) {
      test(`${locale} desktop · ${company} feeds`, async ({ page }) => {
        test.setTimeout(120_000);
        await mockSalik(page, salikPanelFixture);
        await page.goto(`/${locale}/integrations/tars`);
        await expect(page.getByTestId("salik-panel")).toBeVisible({ timeout: 60_000 });
        await page.getByTestId(`salik-company-${company}`).click();
        for (const feed of feeds) {
          await page.getByTestId(`salik-feed-${feed}`).click();
          await expect(page.getByTestId("salik-feed-checked")).toBeVisible();
          const shot = `salik-${locale}-desktop-${company.toLowerCase()}-${feed}.png`;
          await expect(page.getByTestId("salik-panel")).toHaveScreenshot(shot, {
            maxDiffPixelRatio: 0.02,
          });
        }
      });
    }

    test(`${locale} mobile · ELITE pending deadline`, async ({ page }) => {
      test.setTimeout(90_000);
      await page.setViewportSize({ width: 390, height: 844 });
      await mockSalik(page, salikPanelFixture);
      await page.goto(`/${locale}/integrations/tars`);
      await expect(page.getByTestId("salik-panel")).toBeVisible({ timeout: 60_000 });
      await page.getByTestId("salik-company-UNIQUE").click();
      await page.getByTestId("salik-feed-pending").click();
      await expect(page.getByTestId("salik-state")).toBeVisible();
      await expect(page.getByTestId("salik-panel")).toHaveScreenshot(
        `salik-${locale}-mobile-unique-pending.png`,
        { maxDiffPixelRatio: 0.02 },
      );
    });
  }

  test("API error surface", async ({ page }) => {
    await mockSalik(page, [], true);
    await page.goto("/en/integrations/tars");
    await expect(page.getByTestId("salik-error")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("salik-panel")).toHaveScreenshot("salik-en-error.png", {
      maxDiffPixelRatio: 0.02,
    });
  });

  test("violations UNVERIFIED not shown as empty", async ({ page }) => {
    await mockSalik(page, salikPanelFixture);
    await page.goto("/en/integrations/tars");
    await expect(page.getByTestId("salik-panel")).toBeVisible({ timeout: 60_000 });
    await page.getByTestId("salik-feed-violations").click();
    await expect(page.getByTestId("salik-unverified")).toBeVisible();
    await expect(page.getByTestId("salik-empty")).toHaveCount(0);
  });
});