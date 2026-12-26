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

const feeds = ["pending", "parking", "violations", "trips"] as const;
const reviewWidths = [360, 390, 768, 1024, 1366, 1440, 1920] as const;

async function login(page: Page, locale: "ar" | "en") {
  await page.goto(`/${locale}/login`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  if (!page.url().includes("/login")) return;
  await page.locator("#email").waitFor({ state: "visible", timeout: 30_000 });
  await page.waitForFunction(() => {
    const form = document.querySelector("form");
    return Boolean(form && Object.keys(form).some((key) => key.startsWith("__react")));
  }, undefined, { timeout: 30_000 });
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: /login|sign in|دخول/i }).click();
  await page.waitForURL((url) => !url.pathname.includes("/login"), {
    timeout: 120_000,
    waitUntil: "domcontentloaded",
  });
}

async function mockSalik(page: Page, payload: unknown, fail = false) {
  const body = fail
    ? JSON.stringify({ error: { code: "UNAVAILABLE", message: "down" } })
    : JSON.stringify({ data: payload });
  await page.route(/integrations\/tars\/salik\/?(\?.*)?$/, async (route) => {
    await route.fulfill({
      status: fail ? 503 : 200,
      contentType: "application/json",
      body,
    });
  });
  const sessionRows = [
    {
      companyId: 1,
      companyCode: "ELITE",
      companyName: "Elite Fleet",
      portal: "TARS",
      sessionStatus: "ACTIVE",
      sessionExpiresAt: null,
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
  await page.route("**/integrations/tars/sessions", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: sessionRows }),
    });
  });
  await page.route("**/integrations/tars/sessions/stream", async (route) => {
    await route.fulfill({
      status: 200,
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache",
      },
      body: ": ping\n\n",
    });
  });
}

async function openSalikFeed(
  page: Page,
  locale: "ar" | "en",
  company: "ELITE" | "UNIQUE",
  feed: (typeof feeds)[number],
) {
  await mockSalik(page, salikPanelFixture);
  await page.goto(`/${locale}/integrations/tars`);
  await expect(page.getByTestId("salik-panel")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("salik-panel")).toContainText(/Dry run|الوضع التجريبي/, {
    timeout: 15_000,
  });
  await page.getByTestId(`salik-company-${company}`).click();
  await expect(page.getByTestId(`salik-company-${company}`)).toHaveAttribute("aria-selected", "true", {
    timeout: 15_000,
  });
  await page.getByTestId(`salik-feed-${feed}`).click();
  await expect(page.getByTestId("salik-loading")).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByTestId(`salik-feed-${feed}`)).toHaveAttribute("aria-selected", "true");
  if (feed === "violations") {
    if (company === "UNIQUE") {
      await expect(page.getByTestId("salik-unverified")).toBeVisible({ timeout: 15_000 });
    } else {
      await expect(page.getByTestId("salik-empty")).toBeVisible({ timeout: 15_000 });
    }
    await expect(page.getByTestId("salik-txn-card")).toHaveCount(0);
    return;
  }
  if (company === "UNIQUE" && feed === "trips") {
    await expect(page.getByTestId("salik-mismatch-empty")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("salik-txn-card")).toHaveCount(0);
    return;
  }
  const ready = page
    .locator('[data-testid="salik-txn-card"], [data-testid="salik-table"]')
    .locator("visible=true");
  await expect(ready.first()).toBeVisible({ timeout: 15_000 });
}

test.beforeAll(async ({ browser }) => {
  await mkdir(path.dirname(storageStatePath), { recursive: true });
  if (existsSync(storageStatePath)) return;
  const context = await browser.newContext({ baseURL, storageState: undefined });
  const page = await context.newPage();
  await login(page, "en");
  await context.storageState({ path: storageStatePath });
  await context.close();
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.removeItem("diamond.salik.presentation.v1");
  });
});

test.describe("Salik monitor visual", () => {
  test.use({ storageState: storageStatePath });

  for (const locale of ["ar", "en"] as const) {
    for (const company of ["ELITE", "UNIQUE"] as const) {
      test(`${locale} desktop · ${company} feeds`, async ({ page }) => {
        test.setTimeout(180_000);
        await page.setViewportSize({ width: 1440, height: 2400 });
        for (const feed of feeds) {
          await openSalikFeed(page, locale, company, feed);
          const shot = `salik-${locale}-desktop-${company.toLowerCase()}-${feed}.png`;
          await expect(page.getByTestId("salik-panel")).toHaveScreenshot(shot, {
            maxDiffPixelRatio: 0.02,
          });
        }
      });

      test(`${locale} mobile · ${company} feeds`, async ({ page }) => {
        test.setTimeout(180_000);
        await page.setViewportSize({ width: 390, height: 5600 });
        for (const feed of feeds) {
          await openSalikFeed(page, locale, company, feed);
          const shot = `salik-${locale}-mobile-${company.toLowerCase()}-${feed}.png`;
          await expect(page.getByTestId("salik-panel")).toHaveScreenshot(shot, {
            maxDiffPixelRatio: 0.02,
          });
        }
      });
    }
  }

  test("API error surface", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await mockSalik(page, [], true);
    await page.goto("/en/integrations/tars");
    await expect(page.getByTestId("salik-error")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("salik-panel")).toHaveScreenshot("salik-en-error.png", {
      maxDiffPixelRatio: 0.02,
    });
  });

  test("violations UNVERIFIED not shown as empty or zero", async ({ page }) => {
    await mockSalik(page, [salikEliteWithUnverifiedViolations(), salikPanelFixture[1]]);
    await page.goto("/en/integrations/tars");
    await expect(page.getByTestId("salik-panel")).toBeVisible({ timeout: 60_000 });
    await page.getByTestId("salik-feed-violations").click();
    await expect(page.getByTestId("salik-unverified")).toBeVisible();
    await expect(page.getByTestId("salik-empty")).toHaveCount(0);
    await expect(page.getByTestId("salik-feed-count-violations")).toHaveText("—");
    await expect(page.getByTestId("salik-feed-count-violations")).not.toHaveText("0");
  });

  test("UNIQUE stale trips shows COUNT_MISMATCH without verified empty", async ({ page }) => {
    await openSalikFeed(page, "en", "UNIQUE", "trips");
    await expect(page.getByTestId("salik-state")).toContainText(/stale|قديم/i);
    await expect(page.getByTestId("salik-mismatch")).toBeVisible();
    await expect(page.getByTestId("salik-empty")).toHaveCount(0);
    await expect(page.getByTestId("salik-mismatch-empty")).toBeVisible();
    await expect(page.getByTestId("salik-feed-count-trips")).toHaveText("—");
  });

  for (const width of reviewWidths) {
    test(`layout review ${width}px ELITE pending`, async ({ page }) => {
      await page.setViewportSize({ width, height: width < 768 ? 844 : 900 });
      await openSalikFeed(page, "en", "ELITE", "pending");
      await expect(page.getByTestId("salik-company-ELITE")).toBeVisible();
      await expect(page.getByTestId("salik-company-UNIQUE")).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      expect(overflow).toBeFalsy();
      if (width < 1024) {
        await expect(page.getByTestId("salik-txn-card")).toHaveCount(10);
      } else {
        await expect(page.getByTestId("salik-table")).toBeVisible();
        await expect(page.getByTestId("salik-row")).toHaveCount(10);
      }
      await expect(page.getByTestId("salik-range")).toContainText(/1.?10/);
    });
  }

  test("cached search filter pagination and company isolation", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await openSalikFeed(page, "en", "ELITE", "pending");
    await expect(page.getByTestId("salik-range")).toContainText("256");
    await page.getByTestId("salik-search").fill("E-P1255");
    await page.getByTestId("data-search-submit").click();
    await expect(page.getByTestId("salik-row")).toHaveCount(1);
    await page.getByTestId("salik-row").first().getByRole("button").click();
    await expect(page.getByTestId("salik-row-details")).toContainText("E-P1255");
    await page.getByTestId("data-search-clear").click();
    await expect(page.getByTestId("salik-row")).toHaveCount(10);
    await page.getByTestId("salik-next").click();
    await expect(page.getByTestId("salik-range")).toContainText(/11.?20/);
    await page.getByTestId("salik-company-UNIQUE").click();
    await page.getByTestId("salik-feed-pending").click();
    await page.getByTestId("salik-row").first().getByRole("button").click();
    await expect(page.getByTestId("salik-row-details")).toContainText("U-P");
    await expect(page.getByTestId("salik-table")).not.toContainText("E-P");
    await expect(page.getByTestId("salik-range")).toContainText("18");
  });

  test("page size slider column toggle and expandable details", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await openSalikFeed(page, "en", "ELITE", "parking");
    await page.getByTestId("salik-page-size").fill("0");
    await expect(page.getByTestId("salik-row")).toHaveCount(5);
    await page.getByTestId("salik-columns").click();
    await expect(page.getByTestId("salik-column-menu")).toBeVisible();
    await page.getByTestId("salik-row").first().getByRole("button").click();
    await expect(page.getByTestId("salik-row-details")).toBeVisible();
    await expect(page.getByTestId("salik-row-details")).toContainText(/duration|Duration|المدة/i);
  });

  test("toll history mobile shows toll charge not outstanding due", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 1200 });
    await openSalikFeed(page, "en", "ELITE", "trips");
    const ghCard = page
      .getByTestId("salik-txn-card")
      .filter({ hasText: "GH 210" })
      .first();
    await expect(ghCard.getByTestId("salik-txn-headline")).toContainText("4.00");
    await expect(ghCard.getByTestId("salik-txn-headline")).not.toContainText("0.00");
    await page.setViewportSize({ width: 1440, height: 2400 });
    await openSalikFeed(page, "en", "ELITE", "trips");
    const ghRow = page.getByTestId("salik-row").filter({ hasText: "GH 210" }).first();
    await expect(ghRow).toContainText("4.00");
    await expect(page.getByTestId("salik-totals")).toContainText(/Toll charges in this section/i);
    await expect(page.getByTestId("salik-totals")).toContainText("148.00");
  });

  test("mobile pager controls stay visible on narrow pending view", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 700 });
    await openSalikFeed(page, "en", "ELITE", "pending");
    const pager = page.getByTestId("salik-pager");
    await expect(pager.getByTestId("salik-next")).toBeVisible();
    await expect(pager.getByTestId("salik-prev")).toBeVisible();
    await expect(pager.getByTestId("salik-range")).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflow).toBeFalsy();
    const clipped = await pager.getByTestId("salik-next").evaluate((node) => {
      const rect = node.getBoundingClientRect();
      return rect.right > window.innerWidth + 1 || rect.width < 8;
    });
    expect(clipped).toBeFalsy();
  });

  test("pagination keeps every cached pending record reachable", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 844 });
    await openSalikFeed(page, "en", "ELITE", "pending");
    await expect(page.getByTestId("salik-txn-card")).toHaveCount(10);
    await expect(page.getByTestId("salik-range")).toContainText("256");
    for (let step = 0; step < 25; step += 1) {
      await page.getByTestId("salik-next").click();
    }
    await expect(page.getByTestId("salik-range")).toContainText(/251.?256/);
    await expect(page.getByTestId("salik-txn-card")).toHaveCount(6);
    await page.getByTestId("salik-txn-card").last().locator("summary").click();
    await expect(page.getByTestId("salik-txn-card").last()).toContainText("E-P1000");
    await page.getByTestId("salik-company-UNIQUE").click();
    await page.getByTestId("salik-feed-pending").click();
    await expect(page.getByTestId("salik-range")).toContainText("18");
    await page.getByTestId("salik-next").click();
    await expect(page.getByTestId("salik-txn-card")).toHaveCount(8);
    await page.getByTestId("salik-txn-card").last().locator("summary").click();
    await expect(page.getByTestId("salik-panel")).not.toContainText("E-P");
  });
});
