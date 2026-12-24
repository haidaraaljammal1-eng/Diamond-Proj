import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import {
  salikEliteWithUnverifiedViolations,
  salikPanelFixture,
} from "../src/modules/tars-session/salik-panel.fixture";
const email = process.env.PLAYWRIGHT_LOGIN_EMAIL ?? "admin@diamond.test";
const password = process.env.PLAYWRIGHT_LOGIN_PASSWORD ?? "Diamond123!";
const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3100";
const storageStatePath = path.join(process.cwd(), "e2e/.auth/salik-monitor.json");

async function login(page: Page, locale: "ar" | "en") {
  await page.goto(`/${locale}/login`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  if (!page.url().includes("/login")) return;
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: /login|sign in|دخول/i }).click();
  await page.waitForURL((url) => !url.pathname.includes("/login"), {
    timeout: 120_000,
    waitUntil: "domcontentloaded",
  });
}

async function mockSalik(page: Page, salik: unknown) {
  await page.route(/integrations\/tars\/salik\/?(\?.*)?$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: salik }),
    });
  });
  await page.route(/integrations\/tars\/sessions\/?(\?.*)?$/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: [
          {
            companyId: 1,
            companyCode: "ELITE",
            companyName: "Elite Fleet",
            portal: "SALIK",
            sessionStatus: "LOGGED_OUT",
            enabled: true,
            dryRun: true,
            credentialsConfigured: true,
          },
        ],
      }),
    });
  });
}

async function openSalik(page: Page, locale: "en" | "ar") {
  await page.goto(`/${locale}/integrations/tars`, { waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("salik-loading")).toHaveCount(0, { timeout: 90_000 });
  await expect(page.getByTestId("salik-panel")).toBeVisible({ timeout: 90_000 });
}

test.beforeAll(async ({ browser }) => {
  await mkdir(path.dirname(storageStatePath), { recursive: true });
  if (existsSync(storageStatePath)) return;
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await login(page, "en");
  await context.storageState({ path: storageStatePath });
  await context.close();
});

test.describe("Phase 11 focused verification", () => {
  test.use({ storageState: storageStatePath });

  test("desktop full sync shows Synchronized without partial banner", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await mockSalik(page, salikPanelFixture);
    await openSalik(page, "en");
    await expect(page.getByTestId("salik-state")).toContainText(/Synchronized/i);
    await expect(page.getByTestId("salik-partial")).toHaveCount(0);
    for (const feed of ["pending", "parking", "trips", "violations"] as const) {
      await expect(page.getByTestId(`salik-feed-count-${feed}`)).not.toContainText("—");
    }
  });

  test("mobile full sync at 390 shows Synchronized", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockSalik(page, salikPanelFixture);
    await openSalik(page, "en");
    await expect(page.getByTestId("salik-state")).toContainText(/Synchronized/i);
    await expect(page.getByTestId("salik-partial")).toHaveCount(0);
  });

  test("unverified violations downgrade status on desktop and mobile", async ({ page }) => {
    const payload = [salikEliteWithUnverifiedViolations()];
    await page.setViewportSize({ width: 1440, height: 900 });
    await mockSalik(page, payload);
    await openSalik(page, "en");
    await expect(page.getByTestId("salik-state")).toContainText(/Partial sync/i);
    await expect(page.getByTestId("salik-partial")).toBeVisible();

    await page.setViewportSize({ width: 360, height: 740 });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("salik-state")).toContainText(/Partial sync/i);
  });

  test("ELITE pending page 26 remains reachable with 256 rows", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await mockSalik(page, salikPanelFixture);
    await openSalik(page, "en");
    await expect(page.getByTestId("salik-range")).toContainText("256", { timeout: 30_000 });
    await page.getByRole("button", { name: "26", exact: true }).click();
    await expect(page.getByTestId("salik-range")).toContainText(/25[1-6].*256/);
    await expect(page.getByTestId("salik-row")).toHaveCount(6);
    await expect(page.getByTestId("salik-next")).toBeDisabled();
  });

  test("mobile scroll reaches transaction cards and pagination", async ({ page }) => {
    await mockSalik(page, salikPanelFixture);
    for (const width of [360, 390] as const) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/en/integrations/tars", { waitUntil: "domcontentloaded" });
      await expect(page.getByTestId("salik-txn-card").first()).toBeVisible({ timeout: 60_000 });
      const pager = page.getByTestId("salik-pager");
      await pager.scrollIntoViewIfNeeded();
      await expect(pager).toBeInViewport();
      const cards = page.getByTestId("salik-txn-card");
      const count = await cards.count();
      const last = cards.nth(count - 1);
      await last.scrollIntoViewIfNeeded();
      await expect(last).toBeInViewport();
    }
  });

  test("verified empty pending is distinct from unavailable feed", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await mockSalik(page, [
      {
        companyId: 1,
        code: "ELITE",
        status: "OK",
        feedAvailability: {
          pending: "available",
          parking: "missing",
          trips: "available",
          violations: "available",
        },
        snapshot: {
          balance: 0,
          feeds: {
            pending: { checked: "2026-12-19T10:00:00.000Z", rows: [] },
            trips: { checked: "2026-12-19T10:00:00.000Z", rows: [] },
            violations: { checked: "2026-12-19T10:00:00.000Z", rows: [] },
          },
        },
      },
    ]);
    await openSalik(page, "en");
    await expect(page.getByTestId("salik-empty")).toBeVisible();
    await page.getByTestId("salik-feed-parking").click();
    await expect(page.getByTestId("salik-feed-missing")).toBeVisible();
    await expect(page.getByTestId("salik-empty")).toHaveCount(0);
  });

  test("Arabic deadline highlighting with portal-shaped expires", async ({ page }) => {
    await page.clock.install({ time: new Date("2026-12-20T12:00:00.000Z") });
    await page.setViewportSize({ width: 390, height: 844 });
    const soonArabic = "21 ديسمبر 2026 07:59:59 م";
    const elite = structuredClone(salikPanelFixture[0]!) as (typeof salikPanelFixture)[0];
    elite.snapshot.feeds.pending = {
      checked: "2026-12-19T10:00:00.000Z",
      rows: [
        {
          ref: "E-AR-DEADLINE",
          plate: "AB 123",
          emirate: "دبي",
          at: "2026-12-19T08:00:00.000Z",
          place: "بوابة الشيخ زايد",
          amount: 400,
          due: 400,
          expires: soonArabic,
        },
      ],
    };
    await mockSalik(page, [elite]);
    await openSalik(page, "ar");
    await expect(page.getByTestId("salik-txn-card")).toContainText(soonArabic);
    const deadline = page
      .getByTestId("salik-txn-card")
      .locator('[class*="deadlineSoon"]')
      .first();
    await expect(deadline).toBeVisible();
  });
});