import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import {
  salikEliteWithUnverifiedViolations,
  salikPanelFixture,
} from "../src/modules/tars-session/salik-panel.fixture";
import type { TarsSessionRow } from "../src/modules/tars-session/types/tars-session.types";

const email = process.env.PLAYWRIGHT_LOGIN_EMAIL ?? "admin@diamond.test";
const password = process.env.PLAYWRIGHT_LOGIN_PASSWORD ?? "Diamond123!";
const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3100";
const storageStatePath = path.join(process.cwd(), "e2e/.auth/salik-monitor.json");

function session(partial: Partial<TarsSessionRow> & Pick<TarsSessionRow, "companyId" | "companyCode" | "portal">): TarsSessionRow {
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

const defaultSessions: TarsSessionRow[] = [
  session({ companyId: 1, companyCode: "ELITE", portal: "TARS", sessionStatus: "ACTIVE", lastLoginAt: "2026-12-19T08:00:00.000Z" }),
  session({ companyId: 1, companyCode: "ELITE", portal: "SALIK" }),
  session({ companyId: 2, companyCode: "UNIQUE", portal: "TARS", sessionStatus: "WAITING_OTP", challengeId: "chal-1", maskedDestination: "****1234" }),
  session({ companyId: 2, companyCode: "UNIQUE", portal: "SALIK" }),
];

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

async function mockWorkspace(
  page: Page,
  options: {
    salik?: unknown;
    salikFail?: boolean;
    sessions?: TarsSessionRow[];
  } = {},
) {
  await page.route(/integrations\/tars\/salik\/?(\?.*)?$/, async (route) => {
    if (options.salikFail) {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "down" } }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: options.salik ?? salikPanelFixture }),
    });
  });
  await page.route(/integrations\/tars\/sessions\/?(\?.*)?$/, async (route) => {
    const rows = (options.sessions ?? defaultSessions).map((row) =>
      row.sessionStatus === "WAITING_OTP"
        ? {
            ...row,
            loginOtpExpiresAt:
              row.loginOtpExpiresAt ?? new Date(Date.now() + 180_000).toISOString(),
          }
        : row,
    );
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: rows }),
    });
  });
}

async function openWorkspace(page: Page) {
  await page.goto("/en/integrations/tars");
  await expect(page.getByTestId("integrations-workspace")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("salik-company-ELITE")).toBeVisible({ timeout: 60_000 });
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

test.describe("Integrations workspace", () => {
  test.use({ storageState: storageStatePath });

  test("A/G/K fully synchronized ELITE and UNIQUE isolation", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await mockWorkspace(page);
    await openWorkspace(page);
    await expect(page.getByTestId("salik-range")).toContainText("256", { timeout: 30_000 });
    await page.getByTestId("salik-company-UNIQUE").click();
    await expect(page.getByTestId("salik-panel")).not.toContainText("E-P");
    await expect(page.getByTestId("salik-range")).toContainText("18");
  });

  test("B/C partial balance-only snapshot", async ({ page }) => {
    await mockWorkspace(page, {
      salik: [
        {
          companyId: 1,
          code: "ELITE",
          status: "PARTIAL",
          attempted: "2026-12-19T10:00:00.000Z",
          lastSuccessAt: null,
          feedAvailability: {
            trips: "missing",
            pending: "missing",
            parking: "missing",
            violations: "unverified",
          },
          snapshot: {
            balance: 6300,
            balanceAt: "2026-12-19T10:00:00.000Z",
            feeds: {
              violations: { checked: "2026-12-19T10:00:00.000Z", warning: "UNVERIFIED", rows: [] },
            },
            meta: {
              diagnostics: [
                { feed: "pending", stage: "extract", errorCode: "BAD_MONEY" },
                { feed: "trips", stage: "decode", errorCode: "EXPORT_INVALID" },
              ],
            },
          },
        },
      ],
    });
    await openWorkspace(page);
    await expect(page.getByTestId("salik-partial")).toContainText(/balance was updated/i);
    await expect(page.getByTestId("salik-feed-pending")).toContainText("—");
    await page.getByTestId("salik-diagnostics").locator("summary").click();
    await expect(page.getByTestId("salik-diagnostics")).toContainText(/could not be read|BAD_MONEY/i);
    await expect(page.getByTestId("salik-diagnostics")).not.toContainText("63.00");
  });

  test("D unverified violations stay unverified", async ({ page }) => {
    await mockWorkspace(page, { salik: [salikEliteWithUnverifiedViolations(), salikPanelFixture[1]!] });
    await openWorkspace(page);
    await expect(page.getByTestId("salik-state")).toContainText(/Partial sync/i);
    await page.getByTestId("salik-feed-violations").click();
    await expect(page.getByTestId("salik-unverified")).toBeVisible();
    await expect(page.getByTestId("salik-empty")).toHaveCount(0);
  });

  test("E COUNT_MISMATCH keeps previous semantics", async ({ page }) => {
    await mockWorkspace(page);
    await openWorkspace(page);
    await page.getByTestId("salik-company-UNIQUE").click();
    await page.getByTestId("salik-feed-trips").click();
    await expect(page.getByTestId("salik-mismatch")).toBeVisible();
    await expect(page.getByTestId("salik-empty")).toHaveCount(0);
  });

  test("F zero balance and verified empty pending", async ({ page }) => {
    await mockWorkspace(page, {
      salik: [
        {
          companyId: 1,
          code: "ELITE",
          status: "OK",
          snapshot: {
            balance: 0,
            feeds: {
              pending: { checked: "2026-12-19T10:00:00.000Z", rows: [] },
              parking: { checked: "2026-12-19T10:00:00.000Z", rows: [] },
              trips: { checked: "2026-12-19T10:00:00.000Z", rows: [] },
              violations: { checked: "2026-12-19T10:00:00.000Z", rows: [] },
            },
          },
        },
      ],
    });
    await openWorkspace(page);
    await expect(page.getByTestId("salik-panel")).toContainText("0.00");
    await expect(page.getByTestId("salik-empty")).toBeVisible();
  });

  test("H/I parking paid unpaid and approaching deadlines", async ({ page }) => {
    await mockWorkspace(page);
    await openWorkspace(page);
    await page.getByTestId("salik-feed-parking").click();
    await expect(page.getByTestId("salik-table")).toBeVisible();
    await page.getByTestId("salik-feed-pending").click();
    await expect(page.getByTestId("salik-row").first()).toBeVisible();
  });

  test("J stale UNIQUE remains usable", async ({ page }) => {
    await mockWorkspace(page);
    await openWorkspace(page);
    await page.getByTestId("salik-company-UNIQUE").click();
    await expect(page.getByTestId("salik-stale")).toBeVisible();
  });

  test("L/M TARS authenticated and OTP pending stay reachable", async ({ page }) => {
    await mockWorkspace(page);
    await openWorkspace(page);
    await expect(page.getByText(/Enter portal login OTP|رمز OTP|OTP/i).first()).toBeVisible({
      timeout: 30_000,
    });
    await page.getByTestId("workspace-tab-tars").click();
    await expect(page.getByTestId("tars-workspace")).toContainText(/Active|نشط/i);
    await page.getByTestId("salik-company-UNIQUE").click();
    await expect(page.getByTestId("tars-workspace")).toContainText(/OTP|Waiting/i);
  });

  test("N TARS login and egress failures", async ({ page }) => {
    await mockWorkspace(page, {
      sessions: [
        session({
          companyId: 1,
          companyCode: "ELITE",
          portal: "TARS",
          sessionStatus: "ERROR",
          lastFailureCode: "EGRESS_BLOCKED",
        }),
        session({ companyId: 1, companyCode: "ELITE", portal: "SALIK" }),
      ],
    });
    await openWorkspace(page);
    await page.getByTestId("workspace-tab-tars").click();
    await expect(page.getByTestId("tars-workspace")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("tars-egress-failure")).toBeVisible({ timeout: 30_000 });
    await mockWorkspace(page, {
      sessions: [
        session({
          companyId: 1,
          companyCode: "ELITE",
          portal: "TARS",
          sessionStatus: "ERROR",
          lastFailureCode: "PORTAL_LOGIN_FAILED",
        }),
        session({ companyId: 1, companyCode: "ELITE", portal: "SALIK" }),
      ],
    });
    await page.reload();
    await expect(page.getByTestId("workspace-tab-tars")).toBeVisible({ timeout: 60_000 });
    await page.getByTestId("workspace-tab-tars").click();
    await expect(page.getByTestId("tars-login-failure")).toBeVisible({ timeout: 30_000 });
  });

  test("P settings drawer opens for manage users", async ({ page }) => {
    await mockWorkspace(page);
    await openWorkspace(page);
    await expect(page.getByTestId("workspace-settings")).toBeEnabled();
    await page.getByTestId("workspace-settings").click();
    await expect(page.getByTestId("account-settings-drawer")).toBeVisible();
    await expect(page.getByTestId("account-settings-drawer")).toContainText(/dry run/i);
    await expect(page.getByTestId("account-settings-drawer")).toContainText(/never displayed/i);
    await page.getByTestId("settings-save-state").isDisabled();
  });

  test("O restricted manage permission hides settings", async ({ page }) => {
    await page.route("**/api/auth/session", async (route) => {
      const response = await route.fetch();
      const json = (await response.json()) as {
        user?: { roles?: string[]; permissions?: string[] };
      };
      if (json.user) {
        json.user.roles = ["EMPLOYEE"];
        json.user.permissions = ["tars.operate"];
      }
      await route.fulfill({
        status: response.status(),
        contentType: "application/json",
        body: JSON.stringify(json),
      });
    });
    await mockWorkspace(page, {
      sessions: [
        session({ companyId: 1, companyCode: "ELITE", portal: "TARS", sessionStatus: "LOGGED_OUT" }),
        session({ companyId: 1, companyCode: "ELITE", portal: "SALIK" }),
      ],
    });
    await openWorkspace(page);
    await expect(page.getByTestId("workspace-settings")).toHaveCount(0);
    await page.getByTestId("workspace-tab-tars").click();
    await expect(page.getByTestId("tars-workspace")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("tars-login-now")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("tars-open-settings")).toHaveCount(0);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });

  test("Q recoverable Salik API failure", async ({ page }) => {
    await mockWorkspace(page, { salikFail: true });
    await openWorkspace(page);
    await expect(page.getByTestId("salik-error")).toBeVisible({ timeout: 60_000 });
  });

  test("cached search does not request a portal read", async ({ page }) => {
    let salikCalls = 0;
    await page.route(/integrations\/tars\/salik\/?(\?.*)?$/, async (route) => {
      salikCalls += 1;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: salikPanelFixture }),
      });
    });
    await page.route(/integrations\/tars\/sessions\/?(\?.*)?$/, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: defaultSessions }),
      });
    });
    await openWorkspace(page);
    await expect(page.getByTestId("salik-row").first()).toBeVisible({ timeout: 60_000 });
    await page.waitForTimeout(1500);
    const before = salikCalls;
    await page.getByTestId("salik-search").fill("E-P1255");
    await page.getByTestId("data-search-submit").click();
    await expect(page.getByTestId("salik-row")).toHaveCount(1);
    expect(salikCalls).toBe(before);
  });
});