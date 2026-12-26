import { test, expect, type Page, type Route } from "@playwright/test";

test.use({ channel: "chrome" });
test.describe.configure({ timeout: 90_000 });

const email = process.env.PLAYWRIGHT_LOGIN_EMAIL ?? "admin@diamond.test";
const password = process.env.PLAYWRIGHT_LOGIN_PASSWORD ?? "Diamond123!";

const COMPANY = {
  id: 1,
  code: "ELITE",
  displayName: "ELITE",
  accentColor: "#C9A15C",
};

const GPS_ID = "aaaaaaaa-bbbb-4000-8000-00000000gps1";
const RTA_ID = "aaaaaaaa-bbbb-4000-8000-00000000rta1";
const LATE_ID = "aaaaaaaa-bbbb-4000-8000-00000000late";
const UNMATCHED_ID = "aaaaaaaa-bbbb-4000-8000-00000000unm1";
const AMBIGUOUS_ID = "aaaaaaaa-bbbb-4000-8000-00000000amb1";
const ATTACHED_ID = "aaaaaaaa-bbbb-4000-8000-00000000att1";

function item(overrides: Record<string, unknown> = {}) {
  return {
    id: RTA_ID,
    type: "rta_violation",
    source: "RTA",
    occurredAt: "2026-08-24T11:42:00.000Z",
    amount: 60000,
    currency: "AED",
    confirmationStatus: "confirmed",
    attributionStatus: "matched",
    collectionStatus: "open",
    workState: "collectible",
    locationLabel: "Sheikh Zayed Road",
    gate: null,
    vehicle: {
      id: 21,
      displayName: "Mercedes S",
      plateNumber: "C 24891",
      primaryImageUrl: null,
      operationalStatus: "rented",
    },
    contract: { id: "bbbbbbbb-cccc-4000-8000-000000002489", contractNumber: "24891", status: "ACTIVE" },
    customer: { displayName: "Lina Hassan" },
    company: COMPANY,
    prediction: { predictedByGps: false, confidence: null },
    authoritative: { confirmed: true, externalReference: "RTA-24891" },
    reconciliationAttached: false,
    customerCharge: { confirmed: false, destination: null, customerChargeAmount: null },
    ...overrides,
  };
}

const GPS = item({
  id: GPS_ID,
  type: "salik_toll",
  source: "GPS_INFERENCE",
  amount: null,
  confirmationStatus: "pending_confirmation",
  workState: "awaiting_confirmation",
  prediction: { predictedByGps: true, confidence: "high" },
  authoritative: { confirmed: false, externalReference: null },
  vehicle: {
    id: 900001,
    displayName: "Nissan Sunny",
    plateNumber: "A 1105",
    primaryImageUrl: null,
    operationalStatus: "rented",
  },
});

const UNMATCHED = item({
  id: UNMATCHED_ID,
  type: "salik_toll",
  source: "SALIK",
  attributionStatus: "unmatched",
    workState: "needs_contract",
    contract: null,
    customer: null,
  authoritative: { confirmed: true, externalReference: "SAL-UNMATCHED" },
});

const AMBIGUOUS = item({
  id: AMBIGUOUS_ID,
  attributionStatus: "ambiguous",
  workState: "ambiguous_match",
  authoritative: { confirmed: true, externalReference: "RTA-AMBIGUOUS" },
});

const ATTACHED = item({
  id: ATTACHED_ID,
  type: "salik_violation",
  source: "SALIK",
  amount: 5000,
  reconciliationAttached: true,
  customerCharge: { confirmed: true, destination: "RECONCILIATION", customerChargeAmount: 5000 },
  workState: "collectible",
  authoritative: { confirmed: true, externalReference: "SAL-ATT" },
});

const LATE = item({
  id: LATE_ID,
  amount: 10000,
  contract: { id: "bbbbbbbb-cccc-4000-8000-00000000late", contractNumber: "LATE-100", status: "CLOSED" },
  authoritative: { confirmed: true, externalReference: "RTA-LATE-100" },
});

const ROWS = [GPS, item(), UNMATCHED, AMBIGUOUS, ATTACHED, LATE];

async function staffLogin(page: Page) {
  await page.goto("/ar/login", { waitUntil: "domcontentloaded" });
  const emailField = page.locator("#email");
  await emailField.waitFor({ state: "visible", timeout: 30_000 });
  await page.waitForFunction(() => {
    const form = document.querySelector("form");
    return Boolean(form && Object.keys(form).some((key) => key.startsWith("__react")));
  }, undefined, { timeout: 30_000 });
  await emailField.fill(email);
  await page.locator("#password").fill(password);
  await expect(emailField).toHaveValue(email);
  await page.getByRole("button", { name: /دخول|login|sign in/i }).click();
  await page.waitForURL((url) => !url.pathname.includes("/login"), {
    timeout: 60_000,
    waitUntil: "domcontentloaded",
  });
}

async function waitForViolationsReady(page: Page) {
  await expect(page.getByTestId("road-liabilities-screen")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("road-liabilities-summary")).toBeVisible();
}

async function closeDrawer(page: Page) {
  const close = page.getByTestId("shared-drawer").getByRole("button", { name: /إغلاق|Close/i });
  if (await close.isVisible()) {
    await close.click();
    await expect(page.getByTestId("shared-drawer")).toHaveCount(0);
  }
}

async function json(route: Route, data: unknown, meta?: unknown) {
  await route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify(meta ? { data, meta } : { data }),
  });
}

function detailFor(row: ReturnType<typeof item>) {
  return {
    ...row,
    confirmedAt: "2026-08-24T11:43:00.000Z",
    createdAt: "2026-08-24T11:43:00.000Z",
    updatedAt: "2026-08-24T11:43:00.000Z",
    officialAmount: row.amount,
    customerChargeAmount: (row.customerCharge as { customerChargeAmount: number | null }).customerChargeAmount,
    adjustmentAmount: 0,
    adjustmentReason: null,
    occurrencePrecision: "TIMESTAMP",
    officePaidFils: null,
    officeDueFils: null,
    provenance: [
      {
        id: `${row.id}-prov`,
        sourceKey: String(row.source),
        authoritative: Boolean((row.authoritative as { confirmed: boolean }).confirmed),
        eventType: row.type,
        occurredAt: row.occurredAt,
        receivedAt: row.occurredAt,
        confidence: null,
        externalReference: (row.authoritative as { externalReference: string | null }).externalReference,
        locationLabel: row.locationLabel,
      },
    ],
    adjustmentHistory: [],
  };
}

function reviewFor(row: ReturnType<typeof item>) {
  const attached = Boolean(row.reconciliationAttached);
  const closed = (row.contract as { status?: string } | null)?.status === "CLOSED";
  return {
    state: attached ? "LOCKED" : "AVAILABLE",
    destination: closed ? "POST_CLOSE_RECEIVABLE" : "RECONCILIATION",
    officialAmount: row.amount ?? 0,
    currency: "AED",
    suggestedCustomerChargeAmount: row.amount ?? 0,
    minimumCustomerChargeAmount: row.amount ?? 0,
    customerChargeAmount: attached ? row.amount : null,
    adjustmentAmount: attached ? 0 : null,
    adjustmentReason: null,
    adjustmentNote: null,
    confirmedAt: attached ? "2026-08-24T11:50:00.000Z" : null,
    reconciliationLineId: attached ? "line-1" : null,
    postCloseReceivableId: null,
    reasonCode: null,
    canIncrease: attached,
  };
}

async function mockPopulated(page: Page) {
  await page.route("**/operating-companies**", (route) => json(route, [COMPANY]));
  await page.route("**/road-liabilities/summary**", (route) =>
    json(route, {
      total: ROWS.length,
      pendingConfirmationCount: 1,
      confirmedOpenCount: 2,
      confirmedOpenAmount: 70000,
      matchedCount: 4,
      unmatchedCount: 1,
      ambiguousCount: 1,
      settledCount: 0,
      needsAttentionCount: 2,
      unresolvedExceptionCount: 0,
      outstandingSalikTollAmount: 0,
      outstandingParkingAmount: 0,
      outstandingViolationAmount: 70000,
      byType: { rtaViolations: 3, salikTolls: 2, salikParking: 0, salikViolations: 1 },
      providers: { rtaConfigured: false, salikConfigured: false, tarsTrafficCapabilityVerified: false },
    }),
  );
  await page.route("**/road-liabilities/exceptions**", (route) =>
    json(route, [], { page: 1, pageSize: 20, total: 0, totalPages: 0 }),
  );
  await page.route("**/road-liabilities?**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/summary") || url.pathname.includes("/exceptions")) {
      await route.fallback();
      return;
    }
    const search = url.searchParams.get("search") ?? "";
    const queue = url.searchParams.get("queue");
    let rows = ROWS;
    if (search) {
      rows = rows.filter((row) =>
        String((row.authoritative as { externalReference: string | null }).externalReference ?? "").includes(search),
      );
    }
    if (queue === "settled") rows = [];
    await json(route, rows, { page: 1, pageSize: 20, total: rows.length, totalPages: 1 });
  });
  for (const row of ROWS) {
    await page.route(`**/road-liabilities/${row.id}`, (route) => json(route, detailFor(row)));
    await page.route(`**/road-liabilities/${row.id}/customer-charge`, (route) => json(route, reviewFor(row)));
  }
}

test.describe("Violations & Salik Operations Center", () => {
  test("Arabic desktop empty backend state", async ({ page }) => {
    const writes: string[] = [];
    const detailGets: string[] = [];
    page.on("request", (request) => {
      const url = request.url();
      if (!url.includes("/road-liabilities")) return;
      if (request.method() !== "GET") writes.push(`${request.method()} ${url}`);
      if (/\/road-liabilities\/[^/?]+/.test(url) && !url.includes("/summary") && !url.includes("/exceptions")) {
        detailGets.push(url);
      }
    });

    await staffLogin(page);
    await page.goto("/ar/violations");
    await waitForViolationsReady(page);
    await expect(page.getByRole("heading", { name: "المخالفات وسالك" })).toBeVisible();
    await expect(page.getByTestId("road-liabilities-queues")).toBeVisible();
    await expect(page.getByTestId("road-liabilities-queue-toll")).toBeVisible();
    await expect(page.getByTestId("road-liabilities-queue-exceptions")).toBeVisible();
    await expect(page.getByTestId("road-liabilities-company")).toBeVisible();
    await page.getByTestId("road-liabilities-advanced-toggle").click();
    await expect(page.getByTestId("road-liabilities-advanced")).toBeVisible();
    await expect(page.getByTestId("road-liabilities-summary")).toContainText("رسوم سالك المستحقة");
    await expect(page.getByTestId("road-liabilities-summary")).toContainText("رسوم المواقف المستحقة");
    await expect(page.getByTestId("road-liabilities-summary")).toContainText("إجمالي المستحق على العملاء");
    await expect(page.getByRole("button", { name: "إضافة" })).toHaveCount(0);
    expect(detailGets).toEqual([]);
    expect(writes).toEqual([]);
    await page.screenshot({ path: "e2e/__screens__/violations/ar-desktop-1440.png" });

    await page.setViewportSize({ width: 1366, height: 768 });
    await page.screenshot({ path: "e2e/__screens__/violations/ar-desktop-1366.png" });
  });

  test("mocked populated list, drawer provenance, GPS link", async ({ page }) => {
    await staffLogin(page);
    await mockPopulated(page);
    await page.goto("/ar/violations");
    await waitForViolationsReady(page);
    await expect(page.getByTestId("road-liability-row").first()).toBeVisible();
    await expect(page.getByTestId("road-liabilities-empty")).toHaveCount(0);
    await page.screenshot({ path: "e2e/__screens__/violations/ar-desktop-sim.png" });

    const pending = page.locator(`[data-testid="road-liability-row"][data-liability-id="${GPS_ID}"]`);
    await expect(pending).toBeVisible();
    await expect(pending).toContainText("بانتظار المبلغ الرسمي");
    await expect(pending.getByTestId("road-liability-work-state")).toHaveCount(1);

    await page.getByTestId("road-liabilities-queue-collected").click();
    await expect(page.locator(`[data-testid="road-liability-row"][data-liability-id="${GPS_ID}"]`)).toHaveCount(0);
    await page.getByTestId("road-liabilities-queue-all").click();
    await expect(page.getByTestId("road-liability-row").first()).toBeVisible();

    await pending.click();
    await expect(page.getByTestId("shared-drawer")).toBeVisible();
    await expect(page.getByTestId("road-liability-detail")).toBeVisible();
    await expect(page.getByTestId("road-liability-view-gps")).toBeVisible();
    await expect(page.getByTestId("road-liability-view-contract")).toBeVisible();
    await page.screenshot({ path: "e2e/__screens__/violations/ar-desktop-drawer.png" });

    await page.getByTestId("road-liability-view-gps").click();
    await page.waitForURL((url) => url.pathname.includes("/gps") && url.searchParams.get("vehicleId") === "900001");
  });

  test("customer charge review in the liability drawer", async ({ page }) => {
    const chargeWrites: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("confirm-charge") || request.url().includes("/customer-charge/confirm")) {
        chargeWrites.push(`${request.method()} ${request.url()}`);
      }
    });

    await staffLogin(page);
    await mockPopulated(page);
    await page.goto("/ar/violations");
    await waitForViolationsReady(page);

    await page.locator(`[data-testid="road-liability-row"][data-liability-id="${GPS_ID}"]`).click();
    await expect(page.getByTestId("road-liability-charge-section")).toBeVisible();
    await expect(page.getByTestId("road-liability-charge-review")).toHaveCount(0);
    await expect(page.getByTestId("road-liability-charge-section")).toContainText(
      "بانتظار التأكيد الرسمي قبل إضافة أي مبلغ على العميل",
    );
    await closeDrawer(page);

    await page.locator(`[data-testid="road-liability-row"][data-liability-id="${UNMATCHED_ID}"]`).click();
    await expect(page.getByTestId("road-liability-detail")).toContainText("لم يتم العثور على عقد");
    await expect(page.getByTestId("road-liability-charge-review")).toHaveCount(0);
    await closeDrawer(page);

    await page.locator(`[data-testid="road-liability-row"][data-liability-id="${AMBIGUOUS_ID}"]`).click();
    await expect(page.getByTestId("road-liability-detail")).toContainText("تم العثور على أكثر من احتمال");
    await expect(page.getByTestId("road-liability-charge-review")).toHaveCount(0);
    await closeDrawer(page);

    await page.locator(`[data-testid="road-liability-row"][data-liability-id="${ATTACHED_ID}"]`).click();
    await expect(page.getByTestId("road-liability-charge-section")).toHaveAttribute("data-state", "attached");
    await expect(page.getByTestId("road-liability-charge-section")).toContainText("تمت إضافتها إلى التسوية");
    await closeDrawer(page);

    await page.locator(`[data-testid="road-liability-row"][data-liability-id="${RTA_ID}"]`).click();
    await expect(page.getByTestId("road-liability-charge-section")).toHaveAttribute("data-state", "available");
    await expect(page.getByTestId("road-liability-charge-review")).toBeVisible();
    await expect(page.getByTestId("road-liability-charge-official")).toContainText("AED 600.00");
    await page.screenshot({ path: "e2e/__screens__/violations/ar-desktop-charge-available.png" });

    await page.getByTestId("road-liability-charge-review").click();
    await expect(page.getByTestId("road-liability-charge-dialog")).toBeVisible();
    await expect(page.getByTestId("shared-dialog")).toContainText("تثبيت المبلغ على العميل");
    await expect(page.getByTestId("road-liability-charge-amount")).toHaveValue("600.00");
    await expect(page.getByTestId("road-liability-charge-additional")).toContainText("AED 0.00");
    await expect(page.getByTestId("road-liability-charge-reason")).toHaveCount(0);

    await page.getByTestId("road-liability-charge-amount").fill("500.00");
    await page.getByTestId("road-liability-charge-confirm").click();
    await expect(page.getByTestId("road-liability-charge-dialog")).toContainText(
      "لا يمكن أن يكون المبلغ على العميل أقل من المبلغ الرسمي",
    );

    await page.getByTestId("road-liability-charge-amount").fill("720.00");
    await expect(page.getByTestId("road-liability-charge-additional")).toContainText("AED 120.00");
    await page.getByTestId("road-liability-charge-confirm").click();
    await expect(page.getByTestId("road-liability-charge-dialog")).toContainText("سبب الزيادة مطلوب");
    await page.getByRole("button", { name: "رسوم إدارية" }).click();
    await page.screenshot({ path: "e2e/__screens__/violations/ar-desktop-charge-dialog.png" });
    expect(chargeWrites).toEqual([]);
  });

  test("English LTR drawer and search", async ({ page }) => {
    await staffLogin(page);
    await mockPopulated(page);
    await page.goto("/en/violations");
    await expect(page.getByRole("heading", { name: "Violations & Salik" })).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.getByTestId("road-liabilities-summary")).toContainText("Outstanding Salik tolls");
    await expect(page.getByTestId("road-liabilities-queue-needs_attention")).toBeVisible();
    await page.getByTestId("road-liabilities-search").fill("RTA-24891");
    await page.getByTestId("data-search-submit").click();
    await expect(page.getByTestId("road-liability-row")).toHaveCount(1);
    await page.getByTestId("road-liability-row").click();
    await expect(page.getByTestId("shared-drawer")).toBeVisible();
    await expect(page.getByTestId("road-liability-detail")).toContainText("Traffic Violation");
    await expect(page.getByTestId("road-liability-charge-review")).toContainText("Review Customer Charge");
    await page.getByTestId("road-liability-charge-review").click();
    await expect(page.getByTestId("shared-dialog")).toContainText("Confirm Customer Charge");
    await expect(page.getByTestId("shared-dialog")).toContainText("Official Amount");
    await expect(page.getByTestId("shared-dialog")).toContainText("Customer Charge");
    await page.screenshot({ path: "e2e/__screens__/violations/en-desktop-drawer.png" });
  });

  test("mobile liability cards at 390 and 430", async ({ page }) => {
    await staffLogin(page);
    await mockPopulated(page);
    await page.goto("/ar/violations");
    await waitForViolationsReady(page);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId("road-liability-card").first()).toBeVisible();
    await page.screenshot({ path: "e2e/__screens__/violations/ar-mobile-390.png", fullPage: true });

    await page.setViewportSize({ width: 430, height: 932 });
    await expect(page.getByTestId("road-liability-card").first()).toBeVisible();
    await page.screenshot({ path: "e2e/__screens__/violations/ar-mobile-430.png", fullPage: true });

    await page.getByTestId("road-liability-card").first().click();
    await expect(page.getByTestId("shared-drawer")).toBeVisible();
    await page.getByTestId("shared-drawer").getByRole("button", { name: "إغلاق" }).click();

    await page.locator(`[data-testid="road-liability-card"][data-liability-id="${RTA_ID}"]`).click();
    await page.getByTestId("road-liability-charge-review").click();
    await expect(page.getByTestId("road-liability-charge-dialog")).toBeVisible();
    await page.screenshot({ path: "e2e/__screens__/violations/ar-mobile-430-charge-dialog.png" });

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId("road-liability-charge-dialog")).toBeVisible();
    await page.screenshot({ path: "e2e/__screens__/violations/ar-mobile-390-charge-dialog.png" });
  });

  test("CLOSED late RTA uses the same Charge Review dialog for post-close", async ({ page }) => {
    await staffLogin(page);
    await mockPopulated(page);
    await page.goto("/en/violations");
    await expect(page.getByRole("heading", { name: "Violations & Salik" })).toBeVisible({
      timeout: 60_000,
    });
    await page.getByTestId("road-liabilities-search").fill("RTA-LATE-100");
    await page.getByTestId("data-search-submit").click();
    await expect(page.getByTestId("road-liability-row")).toHaveCount(1);
    await page.getByTestId("road-liability-row").click();
    await expect(page.getByTestId("road-liability-charge-review")).toBeVisible();
    await page.getByTestId("road-liability-charge-review").click();
    await expect(page.getByTestId("road-liability-charge-dialog")).toBeVisible();
    await expect(page.getByTestId("shared-dialog")).toContainText("Confirm Customer Charge");
    await expect(page.getByTestId("shared-dialog")).toContainText(
      "This contract is closed. A post-close receivable will be created without changing the original reconciliation.",
    );
    await page.screenshot({ path: "e2e/__screens__/violations/en-desktop-post-close-charge.png" });
  });
});
