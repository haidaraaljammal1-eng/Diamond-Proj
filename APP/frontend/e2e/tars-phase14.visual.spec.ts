import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

test.use({ channel: "chrome" });

const SHOTS =
  process.env.PHASE14_SHOT_DIR?.trim() ||
  path.resolve(__dirname, "../../../_review/phase14-shots");

fs.mkdirSync(SHOTS, { recursive: true });

const UNIQUE_COMPANY = {
  id: 1,
  code: "UNIQUE",
  displayName: "UNIQUE",
  accentColor: "#C9A15C",
};

const OFFICIAL = (status: string) => ({
  createRental: status,
  updateRental: status,
  returnRental: status,
  settleRental: status,
});

async function waitForBrowserAccessToken(page: Page): Promise<void> {
  await page.waitForFunction(
    async () => {
      const res = await fetch("/api/auth/session", { credentials: "include", cache: "no-store" });
      if (!res.ok) return false;
      const session = (await res.json()) as { accessToken?: string } | null;
      return Boolean(session?.accessToken);
    },
    undefined,
    { timeout: 120_000 },
  );
}

async function mockEventStreams(page: Page) {
  const fulfillSse = (route: import("@playwright/test").Route) =>
    route.fulfill({
      status: 200,
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache",
      },
      body: ": ping\n\n",
    });
  await page.route("**/tars/stream", fulfillSse);
  await page.route("**/sessions/stream", fulfillSse);
}

async function hideDevOverlay(page: Page) {
  await page.addStyleTag({
    content: "nextjs-portal { display: none !important; }",
  });
}

async function login(
  page: Page,
  locale: "ar" | "en",
  creds?: { email: string; password: string },
) {
  await mockEventStreams(page);
  await page.goto(`/${locale}/dashboard`, { waitUntil: "domcontentloaded" });
  await hideDevOverlay(page);
  if (page.url().includes("/login") || creds) {
    if (!page.url().includes("/login")) {
      await page.context().clearCookies();
      await page.goto(`/${locale}/login`, { waitUntil: "domcontentloaded" });
    }
    const email = creds?.email ?? process.env.PLAYWRIGHT_LOGIN_EMAIL ?? "admin@diamond.test";
    const password = creds?.password ?? process.env.PLAYWRIGHT_LOGIN_PASSWORD ?? "Diamond123!";
    await page.locator("#email").waitFor({ state: "visible", timeout: 30_000 });
    await page.locator("#email").fill(email);
    await page.locator("#password").fill(password);
    await page.getByRole("button", { name: /دخول|login|sign in/i }).click();
    await page.waitForURL((url) => !url.pathname.includes("/login"), { timeout: 60_000 });
  }
  await waitForBrowserAccessToken(page);
}

async function openFirstContract(page: Page, locale: "ar" | "en") {
  await page.goto(`/${locale}/contracts`, { waitUntil: "domcontentloaded" });
  const table = page.getByTestId("contracts-table");
  await expect(table).toBeVisible({ timeout: 90_000 });
  await page.locator("[data-testid=contracts-table] tbody tr").first().click();
  await expect(page.getByTestId("contract-detail")).toBeVisible({ timeout: 90_000 });
  await expect(page.getByTestId("contract-tars")).toBeVisible({ timeout: 60_000 });
}

function mockTars(page: Page, body: Record<string, unknown>) {
  return page.route("**/contracts/*/tars", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: {
          tars: {
            company: UNIQUE_COMPANY,
            configured: true,
            lastSuccessfulSyncAt: null,
            operationDetails: {},
            operations: OFFICIAL("SUCCEEDED"),
            ...body,
          },
        },
      }),
    }),
  );
}

async function shot(page: Page, name: string) {
  await hideDevOverlay(page);
  const confirm = page.getByTestId("tars-close-confirm");
  if (await confirm.isVisible().catch(() => false)) {
    const dialog = page.locator('[data-testid="shared-dialog"] [role="dialog"]');
    await dialog.screenshot({ path: path.join(SHOTS, `${name}-section.png`) });
    await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
    return;
  }
  const tars = page.getByTestId("contract-tars");
  if (await tars.count()) {
    await expect(
      tars.getByText(/TARS Integration Status|حالة الربط مع TARS/),
    ).toBeVisible({ timeout: 60_000 });
    await expect(tars.getByText(/Create Rental|إنشاء إيجار|Unable to load|تعذر تحميل/)).toBeVisible({
      timeout: 60_000,
    });
    await tars.scrollIntoViewIfNeeded();
    await tars.screenshot({ path: path.join(SHOTS, `${name}-section.png`) });
  }
  const warning = page.getByTestId("vehicle-tars-open-warning");
  if (await warning.count()) {
    await warning.scrollIntoViewIfNeeded();
  }
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
}


test.describe("Phase 14 TARS staff controls", () => {
  test("English desktop close button and confirmation", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await login(page, "en");
    await mockTars(page, {
      externalRentalDid: "DID-P14-OPEN",
      diamondContractStatus: "REVIEW",
      externalAgreementStatus: "OPEN",
      closeAction: { eligible: true, ineligibleReasons: [] },
      operations: { ...OFFICIAL("SUCCEEDED"), returnRental: "NOT_STARTED" },
    });
    await openFirstContract(page, "en");
    const tars = page.getByTestId("contract-tars");
    await expect(tars.getByTestId("tars-close-agreement")).toBeVisible({ timeout: 60_000 });
    await shot(page, "en-desktop-contract-tars-close");
    await tars.getByTestId("tars-close-agreement").click();
    await expect(page.getByTestId("tars-close-confirm")).toBeVisible();
    await shot(page, "en-desktop-close-confirm");
  });

  test("Arabic desktop RTL close confirmation", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await login(page, "ar");
    await mockTars(page, {
      externalRentalDid: "DID-P14-OPEN",
      diamondContractStatus: "REVIEW",
      externalAgreementStatus: "OPEN",
      closeAction: { eligible: true, ineligibleReasons: [] },
      operations: { ...OFFICIAL("SUCCEEDED"), returnRental: "NOT_STARTED" },
    });
    await openFirstContract(page, "ar");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByTestId("tars-close-agreement")).toBeVisible();
    await shot(page, "ar-desktop-contract-tars-close");
    await page.getByTestId("tars-close-agreement").click();
    await expect(page.getByTestId("tars-close-confirm")).toBeVisible();
    await shot(page, "ar-desktop-close-confirm");
  });

  test("English pending failed uncertain closed and manual states", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await login(page, "en");

    await mockTars(page, {
      externalAgreementStatus: "OPEN",
      closeAction: { eligible: false, ineligibleReasons: ["CLOSE_IN_PROGRESS"] },
      operations: { ...OFFICIAL("SUCCEEDED"), returnRental: "PENDING_PROVIDER" },
    });
    await openFirstContract(page, "en");
    await expect(page.getByText("A close operation is already in progress")).toBeVisible();
    await shot(page, "en-desktop-close-pending");

    await page.unroute("**/contracts/*/tars");
    await mockTars(page, {
      closeAction: { eligible: false, ineligibleReasons: ["CREATE_NOT_SUCCEEDED"] },
      operations: { ...OFFICIAL("SUCCEEDED"), createRental: "FAILED", returnRental: "NOT_STARTED" },
      operationDetails: {
        createRental: {
          status: "FAILED",
          attempt: 1,
          waitingFor: null,
          lastErrorCode: "PORTAL_SUBMIT_FAILED",
          evidenceKey: null,
          portalJobId: "job-failed",
        },
      },
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await openFirstContract(page, "en");
    await shot(page, "en-desktop-close-failed");

    await page.unroute("**/contracts/*/tars");
    await mockTars(page, {
      closeAction: { eligible: false, ineligibleReasons: ["UNCERTAIN_OUTCOME"] },
      operations: { ...OFFICIAL("SUCCEEDED"), returnRental: "FAILED" },
      operationDetails: {
        returnRental: {
          status: "FAILED",
          attempt: 1,
          waitingFor: null,
          lastErrorCode: "UNKNOWN_OUTCOME",
          evidenceKey: null,
          portalJobId: "job-uncertain",
        },
      },
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await openFirstContract(page, "en");
    await expect(page.getByText(/uncertain outcome/i)).toBeVisible();
    await shot(page, "en-desktop-close-uncertain");

    await page.unroute("**/contracts/*/tars");
    await mockTars(page, {
      externalAgreementStatus: "CLOSED",
      closeAction: { eligible: false, ineligibleReasons: ["ALREADY_CLOSED"] },
      operations: OFFICIAL("SUCCEEDED"),
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await openFirstContract(page, "en");
    await expect(page.getByText("Already closed on TARS")).toBeVisible();
    await shot(page, "en-desktop-close-completed");

    await page.unroute("**/contracts/*/tars");
    await mockTars(page, {
      externalRentalDid: "DID-MANUAL",
      closeAction: { eligible: true, ineligibleReasons: [] },
      operations: { ...OFFICIAL("NOT_STARTED"), returnRental: "NOT_STARTED" },
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await openFirstContract(page, "en");
    await expect(page.getByTestId("tars-close-agreement")).toBeVisible();
    await shot(page, "en-desktop-manual-linked");
  });

  test("Arabic mobile pending and closed states", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page, "ar");
    await mockTars(page, {
      externalAgreementStatus: "OPEN",
      closeAction: { eligible: false, ineligibleReasons: ["CLOSE_IN_PROGRESS"] },
      operations: { ...OFFICIAL("SUCCEEDED"), returnRental: "PENDING_PROVIDER" },
    });
    await openFirstContract(page, "ar");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await shot(page, "ar-mobile-close-pending");

    await page.unroute("**/contracts/*/tars");
    await mockTars(page, {
      externalAgreementStatus: "CLOSED",
      closeAction: { eligible: false, ineligibleReasons: ["ALREADY_CLOSED"] },
      operations: OFFICIAL("SUCCEEDED"),
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await openFirstContract(page, "ar");
    await shot(page, "ar-mobile-close-completed");
  });

  test("open agreement warning during new rental", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await login(page, "en");
    const token = process.env.PLAYWRIGHT_BEARER_TOKEN ?? "";
    const api = process.env.PLAYWRIGHT_API_URL ?? "";
    const plate = `PW${Date.now().toString(36).slice(-4)}`;
    const created = await page.request.post(`${api}/vehicles`, {
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      data: {
        companyId: 2,
        vehicleName: `P14-WARN-${Date.now()}`,
        plateNumber: plate,
        dailyRate: 300,
      },
    });
    expect(created.ok()).toBeTruthy();
    const vehicle = (await created.json()) as { data: { id: number; plateNumber?: string } };

    await page.route(`**/vehicles/${vehicle.data.id}/tars-open-agreement**`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            contractId: "11111111-1111-4111-8111-111111111111",
            contractNumber: "P14-PREV-OPEN",
            externalRentalDid: "DID-PREV-OPEN",
            manualTarsReference: null,
            canViewContract: true,
          },
        }),
      }),
    );

    await page.goto("/en/vehicles", { waitUntil: "domcontentloaded" });
    await page.getByTestId("vehicle-search").fill(plate);
    await page.getByTestId("data-search-submit").click();
    const card = page.locator(`[data-testid=vehicle-card][data-record-id="${vehicle.data.id}"]`);
    await expect(card).toBeVisible({ timeout: 90_000 });
    await card.getByRole("button", { name: /^Available$/ }).click();
    await expect(page.getByTestId("rental-collection-mode-electronic")).toBeVisible();
    await page.getByTestId("rental-collection-mode-electronic").click();
    await page.getByRole("button", { name: /^Continue$/ }).click();
    await expect(page.getByTestId("vehicle-tars-open-warning")).toBeVisible({ timeout: 30_000 });
    await shot(page, "en-desktop-open-agreement-warning");

    await page.setViewportSize({ width: 390, height: 844 });
    await shot(page, "en-mobile-open-agreement-warning");
  });

  test("Arabic warning and mobile close confirmation", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await login(page, "ar");
    const token = process.env.PLAYWRIGHT_BEARER_TOKEN ?? "";
    const api = process.env.PLAYWRIGHT_API_URL ?? "";
    const plate = `PA${Date.now().toString(36).slice(-4)}`;
    const created = await page.request.post(`${api}/vehicles`, {
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      data: {
        companyId: 2,
        vehicleName: `P14-WARN-AR-${Date.now()}`,
        plateNumber: plate,
        dailyRate: 300,
      },
    });
    expect(created.ok()).toBeTruthy();
    const vehicle = (await created.json()) as { data: { id: number } };
    await page.route(`**/vehicles/${vehicle.data.id}/tars-open-agreement**`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            contractId: "11111111-1111-4111-8111-111111111111",
            contractNumber: "P14-PREV-OPEN",
            externalRentalDid: "DID-PREV-OPEN",
            manualTarsReference: null,
            canViewContract: true,
          },
        }),
      }),
    );
    await page.goto("/ar/vehicles", { waitUntil: "domcontentloaded" });
    await page.getByTestId("vehicle-search").fill(plate);
    await page.getByTestId("data-search-submit").click();
    const card = page.locator(`[data-testid=vehicle-card][data-record-id="${vehicle.data.id}"]`);
    await expect(card).toBeVisible({ timeout: 90_000 });
    await card.getByRole("button", { name: /متاحة|Available/ }).click();
    await expect(page.getByTestId("rental-collection-mode-electronic")).toBeVisible();
    await page.getByTestId("rental-collection-mode-electronic").click();
    await page.getByRole("button", { name: /متابعة|Continue/ }).click();
    await expect(page.getByTestId("vehicle-tars-open-warning")).toBeVisible({ timeout: 30_000 });
    await shot(page, "ar-desktop-open-agreement-warning");

    await page.setViewportSize({ width: 390, height: 844 });
    await mockTars(page, {
      closeAction: { eligible: true, ineligibleReasons: [] },
      operations: { ...OFFICIAL("SUCCEEDED"), returnRental: "NOT_STARTED" },
      externalAgreementStatus: "OPEN",
    });
    await openFirstContract(page, "ar");
    await expect(page.getByTestId("tars-close-agreement")).toBeVisible();
    await shot(page, "ar-mobile-contract-tars");
    await page.getByTestId("tars-close-agreement").click();
    await expect(page.getByTestId("tars-close-confirm")).toBeVisible();
    await shot(page, "ar-mobile-close-confirm");
  });

  test("permission-restricted staff cannot see close action", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.context().clearCookies();
    await login(page, "en", {
      email: process.env.PLAYWRIGHT_RESTRICTED_EMAIL ?? "tars-restricted@diamond.test",
      password: process.env.PLAYWRIGHT_RESTRICTED_PASSWORD ?? "Diamond123!",
    });
    await mockTars(page, {
      closeAction: { eligible: true, ineligibleReasons: [] },
      operations: { ...OFFICIAL("SUCCEEDED"), returnRental: "NOT_STARTED" },
    });
    await openFirstContract(page, "en");
    const tars = page.getByTestId("contract-tars");
    await expect(tars.getByText("Create Rental")).toBeVisible({ timeout: 60_000 });
    const session = (await page.evaluate(async () => {
      const res = await fetch("/api/auth/session", { credentials: "include", cache: "no-store" });
      return res.json();
    })) as { user?: { permissions?: string[]; roles?: string[] } };
    expect(session.user?.roles ?? []).not.toContain("system_admin");
    expect(session.user?.permissions ?? []).not.toContain("tars.operate");
    await expect(page.getByTestId("tars-close-agreement")).toHaveCount(0);
    await shot(page, "en-desktop-restricted-staff");

    await page.setViewportSize({ width: 390, height: 844 });
    await shot(page, "en-mobile-restricted-staff");
  });
});
