import { test, expect, type Page } from "@playwright/test";

/**
 * Read-only TARS integration status in the Contract Drawer.
 *
 * The real backend is unconfigured, so the live assertions cover the
 * "Not Connected / all Not Started" screen. SUCCEEDED / PROCESSING / FAILED are
 * rendered from an intercepted projection response — a UI fixture only. No
 * runtime TARS success is ever fabricated.
 */

test.use({ channel: "chrome" });

const email = process.env.PLAYWRIGHT_LOGIN_EMAIL ?? "admin@diamond.test";
const password = process.env.PLAYWRIGHT_LOGIN_PASSWORD ?? "Diamond123!";

const SHOTS = "e2e/__screens__/tars";

/**
 * The TARS section loads behind its own skeleton, so the first assertion on its
 * content waits out the projection request rather than the default 5s.
 */
const expectLoaded = expect.configure({ timeout: 60_000 });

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

async function login(page: Page, locale: "ar" | "en") {
  await mockEventStreams(page);
  const session = (await page.request.get("/api/auth/session").then((r) => r.json())) as {
    user?: { email?: string };
  } | null;
  if (session?.user?.email) {
    if (page.url() === "about:blank") {
      await page.goto(`/${locale}/dashboard`, { waitUntil: "domcontentloaded" });
    }
    await waitForBrowserAccessToken(page);
    return;
  }

  await page.goto(`/${locale}/login`);
  await page.locator("#email").waitFor({ state: "visible", timeout: 30_000 });
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: /دخول|login|sign in/i }).click();
  await page.waitForURL((url) => !url.pathname.includes("/login"), { timeout: 60_000 });
  await waitForBrowserAccessToken(page);
}

/**
 * Waits for the desk to settle on a cold `next dev` server, where the first
 * compile of a route can outlast the default locator timeout.
 */
const DESK_TIMEOUT = 90_000;

/** Opens the first contract row, or skips when the desk is empty. */
async function openFirstContract(page: Page, locale: "ar" | "en") {
  await page.goto(`/${locale}/contracts`, { waitUntil: "domcontentloaded" });
  const table = page.getByTestId("contracts-table");
  const empty = page.getByTestId("contracts-empty");
  await expect(table.or(empty)).toBeVisible({ timeout: DESK_TIMEOUT });
  if (!(await table.isVisible())) test.skip(true, "No contract in this environment");
  await page.locator("[data-testid=contracts-table] tbody tr").first().click();
  await expect(page.getByTestId("contract-detail")).toBeVisible({ timeout: DESK_TIMEOUT });
}

/** Matches the real projection: the Backend always routes from Contract.company. */
const UNIQUE_COMPANY = {
  id: 1,
  code: "UNIQUE",
  displayName: "UNIQUE",
  accentColor: "#C9A15C",
};
const ELITE_COMPANY = {
  id: 2,
  code: "ELITE",
  displayName: "ELITE",
  accentColor: "#3E5C76",
};

function mockTars(
  page: Page,
  body: {
    configured: boolean;
    externalContractId: string | null;
    lastSuccessfulSyncAt: string | null;
    operations: Record<string, string>;
    operationDetails?: Record<string, unknown>;
    company?: typeof UNIQUE_COMPANY;
    externalRentalDid?: string | null;
  },
) {
  return page.route("**/contracts/*/tars", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: {
          tars: {
            company: UNIQUE_COMPANY,
            operationDetails: body.operationDetails ?? {},
            ...body,
          },
        },
      }),
    }),
  );
}

const OFFICIAL = (status: string) => ({
  createRental: status,
  updateRental: status,
  returnRental: status,
  settleRental: status,
});

const ALL = (status: string) => ({
  ...OFFICIAL(status),
  registerContract: status,
  contractAcceptance: status,
  handover: status,
  returnDocumentation: status,
  completeContract: status,
});

test.describe("TARS integration status — live unconfigured backend", () => {
  test("Arabic drawer shows RTL TARS section, Not Connected, four official Not Started", async ({
    page,
  }) => {
    await login(page, "ar");
    await openFirstContract(page, "ar");

    const tars = page.getByTestId("contract-tars");
    await expect(tars).toBeVisible();
    await expect(tars.getByText("حالة الربط مع TARS")).toBeVisible();
    await expectLoaded(tars.getByText("غير متصل حالياً")).toBeVisible();
    await expect(
      tars.getByText("سيتم تفعيل المزامنة عند ربط واجهة TARS الرسمية."),
    ).toBeVisible();

    for (const label of [
      "إنشاء إيجار",
      "تحديث الإيجار",
      "إغلاق على تارس",
    ])
      await expect(tars.getByText(label, { exact: true })).toBeVisible();

    await expect(tars.getByText("لم يبدأ", { exact: true })).toHaveCount(3);
    await expect(page.getByTestId("contract-timeline")).toBeVisible();

    await tars.screenshot({ path: `${SHOTS}/ar-not-connected.png` });
    await page.screenshot({ path: `${SHOTS}/ar-drawer.png` });
  });

  test("English drawer shows LTR TARS section", async ({ page }) => {
    await login(page, "en");
    await openFirstContract(page, "en");

    const tars = page.getByTestId("contract-tars");
    await expect(tars.getByText("TARS Integration Status")).toBeVisible();
    await expectLoaded(tars.getByText("Not Connected")).toBeVisible();
    for (const label of [
      "Create Rental",
      "Update Rental",
      "Close on TARS",
    ])
      await expect(tars.getByText(label, { exact: true })).toBeVisible();
    await expect(tars.getByText("Not Started", { exact: true })).toHaveCount(3);

    await tars.screenshot({ path: `${SHOTS}/en-not-connected.png` });
    await page.screenshot({ path: `${SHOTS}/en-drawer.png` });
  });

  test("mobile 390px keeps the section readable without horizontal overflow", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page, "ar");
    await openFirstContract(page, "ar");

    const tars = page.getByTestId("contract-tars");
    await expect(tars).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);

    await tars.scrollIntoViewIfNeeded();
    await tars.screenshot({ path: `${SHOTS}/ar-mobile-390-section.png` });
    await page.screenshot({ path: `${SHOTS}/ar-mobile-390.png` });
  });
});

test.describe("TARS workflow indicators", () => {
  /**
   * The dev database only holds early-lifecycle contracts, so the Car-Out,
   * Car-In and Close surfaces are reached with a fixture detail response. UI
   * verification only — nothing here is written and no TARS call is made.
   */
  function mockDetail(page: Page, overrides: Record<string, unknown>) {
    return page.route(
      (url) => /\/backend-api\/contracts\/[^/]+$/.test(url.pathname),
      async (route) => {
        if (route.request().method() !== "GET") {
          await route.continue();
          return;
        }
        const upstream = await route.fetch();
        const payload = (await upstream.json()) as { data: Record<string, unknown> };
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ data: { ...payload.data, ...overrides } }),
        });
      },
    );
  }

  const NO_ACTIONS = {
    canGenerateRentalLink: false,
    canConfirmPayment: false,
    canCarOut: false,
    canGenerateReturnLink: false,
    canCarIn: false,
    canReconcile: false,
    canClose: false,
    canRenew: false,
  };

  test("Car-Out dialog shows the read-only handover state and no TARS action", async ({
    page,
  }) => {
    await login(page, "en");
    await mockTars(page, {
      configured: true,
      externalContractId: "TARS-2026-000411",
      lastSuccessfulSyncAt: null,
      operations: { ...ALL("SUCCEEDED"), handover: "PENDING", createRental: "PENDING" },
    });
    await mockDetail(page, {
      status: "PAID",
      actions: { ...NO_ACTIONS, canCarOut: true },
    });
    await page.route(
      (url) => /\/contracts\/[^/]+\/car-out$/.test(url.pathname),
      async (route) => {
        if (route.request().method() !== "GET") {
          await route.continue();
          return;
        }
        const upstream = await route.fetch();
        const raw = await upstream.text();
        let payload: { data: { actions?: Record<string, boolean> } } = { data: {} };
        if (upstream.ok()) {
          try {
            payload = JSON.parse(raw) as typeof payload;
          } catch {
            /* ignore */
          }
        }
        payload.data.actions = { ...payload.data.actions, canEdit: true };
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(payload),
        });
      },
    );
    await openFirstContract(page, "en");

    await page.getByTestId("shared-drawer").getByRole("button", { name: /^Car-Out$/ }).click();
    const dialog = page.getByRole("dialog", { name: /Car-out handover/i });
    await expect(dialog).toBeVisible();
    await expectLoaded(dialog.getByText("TARS Create rental")).toBeVisible();
    await expect(dialog.getByText("Pending", { exact: true })).toBeVisible();
    // The handover form is untouched: its only submit is the Diamond action.
    await expect(dialog.getByRole("button", { name: "Next: photograph vehicle" })).toBeVisible();

    await dialog.screenshot({ path: `${SHOTS}/en-car-out-inline.png` });
  });

  test("Close dialog shows the read-only completion state", async ({ page }) => {
    await login(page, "en");
    await mockTars(page, {
      configured: true,
      externalContractId: null,
      lastSuccessfulSyncAt: null,
      operations: { ...ALL("SUCCEEDED"), completeContract: "NOT_STARTED", settleRental: "NOT_STARTED" },
    });
    await mockDetail(page, {
      status: "REVIEW",
      actions: { ...NO_ACTIONS, canClose: true },
    });
    await openFirstContract(page, "en");

    await page
      .getByTestId("shared-drawer")
      .getByRole("button", { name: /^Close contract$/ })
      .click();
    const dialog = page.getByRole("dialog", { name: /Close contract\?/ });
    await expect(dialog).toBeVisible();
    await expectLoaded(dialog.getByText("TARS Settle")).toBeVisible();
    await expect(dialog.getByText("Not Started", { exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: /^Close contract$/ })).toBeEnabled();

    await dialog.screenshot({ path: `${SHOTS}/en-close-inline.png` });
  });

  test("Car-In record in the drawer shows the read-only return state", async ({ page }) => {
    await login(page, "en");
    await mockTars(page, {
      configured: true,
      externalContractId: null,
      lastSuccessfulSyncAt: null,
      operations: { ...ALL("NOT_STARTED"), returnDocumentation: "SUCCEEDED", returnRental: "SUCCEEDED" },
    });
    await mockDetail(page, {
      status: "REVIEW",
      actions: NO_ACTIONS,
      carIn: {
        id: "fixture-car-in",
        occurredAt: "2026-09-09T08:00:00.000Z",
        mileageIn: 41250,
        fuelIn: "3/4",
        notes: null,
        photos: [],
      },
    });
    await openFirstContract(page, "en");

    const carInSection = page
      .getByTestId("contract-detail")
      .locator("section")
      .filter({ hasText: "Car-In" })
      .first();
    await expectLoaded(carInSection.getByText("TARS Return", { exact: true })).toBeVisible();
    await expect(carInSection.getByText("Synced", { exact: true })).toBeVisible();

    await carInSection.screenshot({ path: `${SHOTS}/en-car-in-inline.png` });
  });
});

test.describe("TARS integration status — mocked projection states", () => {
  test("connected contract renders reference, last sync and mixed states", async ({
    page,
  }) => {
    await login(page, "en");
    await mockTars(page, {
      configured: true,
      externalContractId: "TARS-2026-000411",
      externalRentalDid: "TARS-2026-000411",
      lastSuccessfulSyncAt: "2026-09-09T09:30:00.000Z",
      operations: {
        ...OFFICIAL("NOT_STARTED"),
        createRental: "SUCCEEDED",
        updateRental: "PROCESSING",
        returnRental: "FAILED",
        settleRental: "NOT_STARTED",
      },
    });
    await openFirstContract(page, "en");

    const tars = page.getByTestId("contract-tars");
    await expectLoaded(tars.getByText("Connected")).toBeVisible();
    // Company is identity, not connection state: both are shown, separately.
    await expect(tars.locator('[data-company-code="UNIQUE"]')).toBeVisible();
    await expect(tars.getByText("TARS-2026-000411")).toBeVisible();
    await expect(tars.getByText("Last Sync")).toBeVisible();
    await expect(tars.getByText("Synced", { exact: true })).toHaveCount(1);
    await expect(tars.getByText("Syncing", { exact: true })).toBeVisible();
    await expect(tars.getByText("Sync Failed", { exact: true })).toBeVisible();
    await expect(tars.getByText("Close on TARS", { exact: true })).toBeVisible();
    await expect(tars.getByText("Settle", { exact: true })).toHaveCount(0);

    await tars.screenshot({ path: `${SHOTS}/en-connected-mixed.png` });
  });

  test("failed create rental shows staff retry when operate permission is present", async ({
    page,
  }) => {
    await login(page, "en");
    await mockTars(page, {
      configured: true,
      externalContractId: "TARS-2026-000411",
      lastSuccessfulSyncAt: null,
      operations: { ...OFFICIAL("NOT_STARTED"), createRental: "PROCESSING" },
      operationDetails: {
        createRental: {
          status: "WAITING_INPUT",
          attempt: 1,
          waitingFor: "employeeTarsName",
          lastErrorCode: null,
          evidenceKey: null,
          portalJobId: "job-retry-fixture",
          missing: ["employeeTarsName"],
        },
      },
    });
    await openFirstContract(page, "en");

    const tars = page.getByTestId("contract-tars");
    await tars.scrollIntoViewIfNeeded();
    await expectLoaded(tars.getByRole("button", { name: /Retry/i })).toBeVisible();
    await tars.screenshot({ path: `${SHOTS}/en-retry-create-rental.png` });
  });

  test("Arabic connected contract keeps the reference readable in RTL", async ({
    page,
  }) => {
    await login(page, "ar");
    await mockTars(page, {
      configured: true,
      company: ELITE_COMPANY,
      externalContractId: "TARS-2026-000411",
      externalRentalDid: "TARS-2026-000411",
      lastSuccessfulSyncAt: "2026-09-09T09:30:00.000Z",
      operations: ALL("SUCCEEDED"),
    });
    await openFirstContract(page, "ar");

    const tars = page.getByTestId("contract-tars");
    await expectLoaded(tars.getByText("متصل", { exact: true })).toBeVisible();
    await expect(tars.getByText("تمت المزامنة", { exact: true })).toHaveCount(3);
    // ELITE TARS is a separate integration; RTL must still say which one.
    await expect(tars.locator('[data-company-code="ELITE"]')).toBeVisible();
    await expect(tars.getByText("TARS-2026-000411")).toBeVisible();

    await tars.screenshot({ path: `${SHOTS}/ar-connected-succeeded.png` });
  });

  test("a failed projection read stays inside the section", async ({ page }) => {
    await login(page, "en");
    await page.route("**/contracts/*/tars", (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({
          error: { code: "INTERNAL_ERROR", message: "boom" },
        }),
      }),
    );
    await openFirstContract(page, "en");

    // The Contract Drawer keeps working.
    await expect(page.getByTestId("contract-detail")).toBeVisible();
    await expect(page.getByTestId("contract-timeline")).toBeVisible();
    await expectLoaded(
      page.getByTestId("contract-tars").getByText("Unable to load TARS integration status."),
    ).toBeVisible();

    await page.getByTestId("contract-tars").screenshot({
      path: `${SHOTS}/en-read-error.png`,
    });
  });
});
