import { test, expect, type Page, type Route } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

test.use({ channel: "chrome" });
test.describe.configure({ timeout: 360_000 });

const SHOTS =
  process.env.PHASE15E_SHOT_DIR?.trim() ||
  path.resolve(__dirname, "../../../_review/phase15e-shots");
fs.mkdirSync(SHOTS, { recursive: true });

const email = process.env.PLAYWRIGHT_LOGIN_EMAIL ?? "admin@diamond.test";
const password = process.env.PLAYWRIGHT_LOGIN_PASSWORD ?? "Diamond123!";

const COMPANY = {
  id: 1,
  code: "ELITE",
  displayName: "ELITE",
  accentColor: "#C9A15C",
};

const LIABILITY_ID = "aaaaaaaa-bbbb-4000-8000-000000001105";
const CONTRACT_ID = "bbbbbbbb-cccc-4000-8000-000000001105";

function listItem(overrides: Record<string, unknown> = {}) {
  return {
    id: LIABILITY_ID,
    type: "salik_toll",
    source: "SALIK",
    occurredAt: "2026-12-20T08:15:00.000Z",
    amount: 600,
    currency: "AED",
    confirmationStatus: "confirmed",
    attributionStatus: "matched",
    collectionStatus: "open",
    workState: "collectible",
    locationLabel: "Al Barsha",
    gate: {
      id: "gate-1",
      networkKey: "SALIK",
      nameEn: "Al Barsha",
      nameAr: "البرشاء",
      externalGateCode: "ABS",
    },
    vehicle: {
      id: 11,
      displayName: "Nissan Sunny",
      plateNumber: "A 1105",
      primaryImageUrl: null,
      operationalStatus: "rented",
    },
    contract: { id: CONTRACT_ID, contractNumber: "1105", status: "ACTIVE" },
    customer: { displayName: "Omar Ali" },
    company: COMPANY,
    prediction: { predictedByGps: false, confidence: null },
    authoritative: { confirmed: true, externalReference: "TRIP-1105" },
    reconciliationAttached: false,
    customerCharge: { confirmed: true, destination: "DIRECT_COLLECTION", customerChargeAmount: 800 },
    ...overrides,
  };
}

const PARKING = listItem({
  id: "aaaaaaaa-bbbb-4000-8000-000000001106",
  type: "salik_parking",
  amount: 1250,
  occurredAt: "2026-12-20T09:00:00.000Z",
  vehicle: {
    id: 12,
    displayName: "Toyota Yaris",
    plateNumber: "B 1106",
    primaryImageUrl: null,
    operationalStatus: "rented",
  },
  contract: { id: CONTRACT_ID, contractNumber: "1105", status: "ACTIVE" },
  customerCharge: { confirmed: false, destination: null, customerChargeAmount: null },
  authoritative: { confirmed: true, externalReference: "PARK-1105" },
});

const PAID = listItem({
  id: "aaaaaaaa-bbbb-4000-8000-000000001108",
  collectionStatus: "settled",
  workState: "settled",
  customerCharge: { confirmed: true, destination: "DIRECT_COLLECTION", customerChargeAmount: 600 },
});

async function waitForHydratedLoginForm(page: Page) {
  await page.locator("#email").waitFor({ state: "visible", timeout: 30_000 });
  await page.waitForFunction(() => {
    const form = document.querySelector("form");
    return Boolean(form && Object.keys(form).some((key) => key.startsWith("__react")));
  }, undefined, { timeout: 30_000 });
}

async function login(
  page: Page,
  locale: "ar" | "en",
  creds?: { email: string; password: string },
) {
  await page.goto(`/${locale}/login`, { waitUntil: "domcontentloaded" });
  if (!page.url().includes("/login")) return;
  await waitForHydratedLoginForm(page);
  const emailField = page.locator("#email");
  await emailField.fill(creds?.email ?? email);
  await page.locator("#password").fill(creds?.password ?? password);
  await expect(emailField).toHaveValue(creds?.email ?? email);
  await page.getByRole("button", { name: /دخول|login|sign in/i }).click();
  await page.waitForURL((url) => !url.pathname.includes("/login"), {
    timeout: 60_000,
    waitUntil: "domcontentloaded",
  });
}

async function shot(page: Page, name: string) {
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  await page.screenshot({
    path: path.join(SHOTS, `${name}.png`),
    fullPage: true,
    animations: "disabled",
    timeout: 30_000,
  });
}

async function json(route: Route, data: unknown, meta?: unknown) {
  if (route.request().resourceType() === "document") {
    await route.continue();
    return;
  }
  await route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify(meta ? { data, meta } : { data }),
  });
}

function summaryFor(kind: string | null, empty = false) {
  if (empty) {
    return {
      total: 0,
      pendingConfirmationCount: 0,
      confirmedOpenCount: 0,
      confirmedOpenAmount: 0,
      matchedCount: 0,
      unmatchedCount: 0,
      ambiguousCount: 0,
      settledCount: 0,
      needsAttentionCount: 0,
      unresolvedExceptionCount: 2,
      outstandingSalikTollAmount: 0,
      outstandingParkingAmount: 0,
      outstandingViolationAmount: 0,
      byType: { rtaViolations: 0, salikTolls: 0, salikParking: 0, salikViolations: 0 },
      providers: {
        rtaConfigured: false,
        salikConfigured: false,
        tarsTrafficCapabilityVerified: false,
      },
    };
  }
  if (kind === "parking") {
    return {
      total: 1,
      pendingConfirmationCount: 0,
      confirmedOpenCount: 1,
      confirmedOpenAmount: 1250,
      matchedCount: 1,
      unmatchedCount: 0,
      ambiguousCount: 0,
      settledCount: 0,
      needsAttentionCount: 0,
      unresolvedExceptionCount: 2,
      outstandingSalikTollAmount: 0,
      outstandingParkingAmount: 1250,
      outstandingViolationAmount: 0,
      byType: { rtaViolations: 0, salikTolls: 0, salikParking: 1, salikViolations: 0 },
      providers: {
        rtaConfigured: false,
        salikConfigured: false,
        tarsTrafficCapabilityVerified: false,
      },
    };
  }
  return {
    total: 3,
    pendingConfirmationCount: 0,
    confirmedOpenCount: 2,
    confirmedOpenAmount: 2050,
    matchedCount: 3,
    unmatchedCount: 0,
    ambiguousCount: 0,
    settledCount: 1,
    needsAttentionCount: 0,
    unresolvedExceptionCount: 2,
    outstandingSalikTollAmount: 800,
    outstandingParkingAmount: 1250,
    outstandingViolationAmount: 0,
    byType: { rtaViolations: 0, salikTolls: 1, salikParking: 1, salikViolations: 0 },
    providers: {
      rtaConfigured: false,
      salikConfigured: false,
      tarsTrafficCapabilityVerified: false,
    },
  };
}

function salikSnapshot(options: {
  ingestEnabled: boolean;
  attachEnabled: boolean;
  linkStatus: string;
  contractId: string | null;
  contractNumber: string | null;
  liabilityId: string | null;
}) {
  return {
    companyId: 1,
    code: "ELITE",
    status: "OK",
    lastSuccessAt: "2026-12-20T12:00:00.000Z",
    feedAvailability: {
      pending: "available",
      parking: "available",
      trips: "available",
      violations: "available",
    },
    snapshot: {
      balance: 6300,
      balanceAt: "2026-12-20T12:00:00.000Z",
      feeds: {
        pending: { checked: "2026-12-20T12:00:00.000Z", rows: [] },
        parking: { checked: "2026-12-20T12:00:00.000Z", rows: [] },
        trips: {
          checked: "2026-12-20T12:00:00.000Z",
          rows: [
            {
              ref: "TRIP-1105",
              plate: "A 1105",
              place: "Al Barsha",
              at: "2026-12-20T08:15:00.000Z",
              amount: 600,
              due: 0,
            },
          ],
        },
        violations: { checked: "2026-12-20T12:00:00.000Z", rows: [] },
      },
    },
    financialIntegration: {
      ingestEnabled: options.ingestEnabled,
      attachEnabled: options.attachEnabled,
      links: [
        {
          feed: "trips",
          officialRef: "TRIP-1105",
          status: options.linkStatus,
          contractId: options.contractId,
          contractNumber: options.contractNumber,
          liabilityId: options.liabilityId,
        },
      ],
    },
  };
}

async function mockWorkspace(page: Page) {
  await page.route("**/operating-companies**", (route) => json(route, [COMPANY]));
  await page.route("**/road-liabilities/summary**", (route) => {
    const url = new URL(route.request().url());
    return json(route, summaryFor(url.searchParams.get("kind")));
  });
  await page.route("**/road-liabilities/exceptions**", (route) =>
    json(
      route,
      [
        {
          id: "cccccccc-dddd-4000-8000-000000001109",
          companyId: 1,
          reason: "CUSTODY_AMBIGUOUS",
          officialRef: "AMB-1109",
          feed: "TRIPS",
          createdAt: "2026-12-20T12:00:00.000Z",
          retryable: false,
          canonicalEventId: "cccccccc-dddd-4000-8000-000000001109",
          attachStatus: "BLOCKED",
          eligibility: "REVIEW",
          liabilityId: null,
          vehicleId: 11,
          plateNumber: "A1105",
          amountFils: 600,
          attributedContractId: null,
        },
        {
          id: "cccccccc-dddd-4000-8000-000000001110",
          companyId: 1,
          reason: "COLLISION_MANUAL",
          officialRef: "DUP-1110",
          feed: "PENDING",
          createdAt: "2026-12-20T12:05:00.000Z",
          retryable: false,
          canonicalEventId: "cccccccc-dddd-4000-8000-000000001110",
          attachStatus: "BLOCKED",
          eligibility: "REVIEW",
          liabilityId: null,
          vehicleId: 11,
          plateNumber: "A1105",
          amountFils: 400,
          attributedContractId: CONTRACT_ID,
        },
      ],
      { page: 1, pageSize: 20, total: 2, totalPages: 1 },
    ),
  );
  await page.route("**/road-liabilities?**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/summary") || url.pathname.includes("/exceptions")) {
      await route.fallback();
      return;
    }
    const kind = url.searchParams.get("kind");
    const rows =
      kind === "parking" ? [PARKING] : kind === "toll" ? [listItem(), PAID] : [listItem(), PARKING, PAID];
    await json(route, rows, { page: 1, pageSize: 20, total: rows.length, totalPages: 1 });
  });
  await page.route(`**/road-liabilities/${LIABILITY_ID}`, (route) =>
    json(route, {
      ...listItem(),
      confirmedAt: "2026-12-20T08:16:00.000Z",
      createdAt: "2026-12-20T08:16:00.000Z",
      updatedAt: "2026-12-20T08:20:00.000Z",
      officialAmount: 600,
      customerChargeAmount: 800,
      adjustmentAmount: 200,
      adjustmentReason: "Manual review increase",
      occurrencePrecision: "TIMESTAMP",
      officePaidFils: 600,
      officeDueFils: 0,
      provenance: [],
      adjustmentHistory: [
        {
          at: "2026-12-20T08:20:00.000Z",
          actorName: "Haidara Admin",
          previousCustomerChargeAmount: 600,
          customerChargeAmount: 800,
          officialAmount: 600,
          adjustmentReason: "Manual review increase",
        },
      ],
    }),
  );
  await page.route(`**/road-liabilities/${LIABILITY_ID}/customer-charge`, (route) =>
    json(route, {
      state: "LOCKED",
      destination: "DIRECT_COLLECTION",
      officialAmount: 600,
      currency: "AED",
      suggestedCustomerChargeAmount: 800,
      minimumCustomerChargeAmount: 600,
      customerChargeAmount: 800,
      adjustmentAmount: 200,
      adjustmentReason: "Manual review increase",
      adjustmentNote: null,
      confirmedAt: "2026-12-20T08:20:00.000Z",
      reconciliationLineId: null,
      postCloseReceivableId: null,
      reasonCode: null,
      canIncrease: true,
    }),
  );
}

test.describe("Phase 15E Salik staff UI", () => {
  test("Arabic desktop workspace, drawer, increase, exceptions", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await login(page, "ar");
    await mockWorkspace(page);
    await page.goto("/ar/violations");
    await expect(page.getByTestId("road-liabilities-summary")).toContainText("AED 8.00");
    await expect(page.getByTestId("road-liabilities-summary")).toContainText("AED 12.50");
    await expect(page.getByTestId("road-liability-row").first()).toBeVisible();
    await expect(page.getByTestId("road-liabilities-summary")).toContainText("AED 20.50");
    await shot(page, "ar-desktop-1440-workspace");

    await page.getByTestId("road-liabilities-queue-parking").click();
    await expect(page.getByTestId("road-liability-row")).toHaveCount(1);
    await expect(page.getByTestId("road-liabilities-summary")).toContainText("AED 12.50");
    await expect(page.getByTestId("road-liabilities-summary")).not.toContainText("AED 8.00");
    await shot(page, "ar-desktop-parking-tab");

    await page.getByTestId("road-liabilities-queue-exceptions").click();
    await expect(page.getByTestId("salik-exceptions-panel")).toBeVisible();
    await expect(page.getByTestId("salik-exceptions-panel")).toContainText("تعذّر تحديد العقد المرتبط");
    await expect(page.getByTestId("salik-exceptions-panel")).not.toContainText("لا تخمّن");
    await expect(page.getByTestId("salik-exceptions-panel")).toContainText("تعارض مع مرجع يدوي");
    await shot(page, "ar-desktop-exceptions");

    await page.getByTestId("road-liabilities-queue-all").click();
    await page.locator(`[data-testid="road-liability-row"][data-liability-id="${LIABILITY_ID}"]`).click();
    await expect(page.getByTestId("road-liability-detail")).toBeVisible();
    await expect(page.getByTestId("road-liability-detail")).toContainText("AED 6.00");
    await expect(page.getByTestId("road-liability-detail")).toContainText("AED 8.00");
    await expect(page.getByTestId("road-liability-adjustment-history")).toContainText("Manual review increase");
    await shot(page, "ar-desktop-drawer");

    await page.getByTestId("road-liability-charge-increase").click();
    await expect(page.getByTestId("road-liability-charge-dialog")).toBeVisible();
    await expect(page.getByTestId("road-liability-charge-current")).toContainText("AED 8.00");
    await page.getByTestId("road-liability-charge-amount").fill("9.00");
    await expect(page.getByTestId("road-liability-charge-additional")).toContainText("AED 1.00");
    await expect(page.getByTestId("road-liability-charge-total-additional")).toContainText("AED 3.00");
    await expect(page.getByTestId("road-liability-charge-dialog")).toContainText("AED 6.00");
    await shot(page, "ar-desktop-adjust-dialog");
  });

  test("English mobile workspace and RTL overflow checks", async ({ page }) => {
    await login(page, "en");
    await mockWorkspace(page);
    for (const width of [360, 390, 768, 1024, 1366, 1440, 1920] as const) {
      await page.setViewportSize({ width, height: width < 768 ? 844 : 900 });
      await page.goto("/en/violations");
      await expect(page.getByTestId("road-liabilities-screen")).toBeVisible({ timeout: 60_000 });
      await expect(page.getByTestId("road-liabilities-summary")).toContainText("AED 20.50");
      if (width < 720) {
        const cards = page.getByTestId("road-liability-card");
        await expect(cards.first()).toBeVisible();
        const first = await cards.nth(0).boundingBox();
        const second = await cards.nth(1).boundingBox();
        expect(first && second && Math.abs(first.y - second.y) < 12).toBeTruthy();
      } else {
        await expect(page.getByTestId("road-liability-row").first()).toBeVisible();
      }
      await expect(page.getByTestId("road-liabilities-loading")).toHaveCount(0);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      expect(overflow).toBeFalsy();
      await shot(page, `en-${width}-workspace`);
      if (width < 720) {
        await page.getByTestId("road-liability-card").first().scrollIntoViewIfNeeded();
        await shot(page, `en-${width}-transactions`);
      }
    }
    for (const width of [360, 390, 768, 1024, 1366, 1440, 1920] as const) {
      await page.setViewportSize({ width, height: width < 768 ? 844 : 900 });
      await page.goto("/ar/violations");
      await expect(page.getByTestId("road-liabilities-summary")).toContainText("AED 20.50");
      if (width < 720) {
        const cards = page.getByTestId("road-liability-card");
        await expect(cards.first()).toBeVisible();
        const first = await cards.nth(0).boundingBox();
        const second = await cards.nth(1).boundingBox();
        expect(first && second && Math.abs(first.y - second.y) < 12).toBeTruthy();
      } else {
        await expect(page.getByTestId("road-liability-row").first()).toBeVisible();
      }
      await expect(page.getByTestId("road-liabilities-loading")).toHaveCount(0);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      expect(overflow).toBeFalsy();
      if (width === 390) {
        await shot(page, "ar-390-workspace");
        await page.getByTestId("road-liability-card").first().scrollIntoViewIfNeeded();
        await shot(page, "ar-390-transactions");
      }
    }
  });

  test("contract finance, recon split, dashboard, salik linkage", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await login(page, "en");
    await mockWorkspace(page);
    await page.route("**/dashboard/overview**", (route) =>
      json(route, {
        generatedAt: "2026-12-20T12:00:00.000Z",
        range: { from: "2026-12-14", to: "2026-12-20" },
        today: { from: "2026-12-20", to: "2026-12-20", offsetMinutes: 240 },
        kpis: {
          activeRentals: 4,
          fleetTotal: 12,
          fleetRented: 4,
          fleetAvailable: 8,
          fleetService: 0,
          rentedToday: 1,
          pendingLinks: 0,
          deliveriesToday: 0,
          readyForDelivery: 0,
          contractsTotal: 10,
        },
        weeklyFinance: null,
        weeklyRentalActivity: null,
        fleetStatus: null,
        todayDeliveries: null,
        todayContracts: null,
        gpsOnline: null,
        roadLiabilities: { outstandingAmount: 2050, outstandingCount: 2, exceptionCount: 2 },
      }),
    );
    await page.goto("/en/dashboard");
    await expect(page.getByText("Open road charges")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText("AED 20.50")).toBeVisible();
    await shot(page, "en-desktop-dashboard");

    await page.route("**/integrations/tars/salik**", (route) =>
      json(route, [
        salikSnapshot({
          ingestEnabled: true,
          attachEnabled: true,
          linkStatus: "customer_liability",
          contractId: CONTRACT_ID,
          contractNumber: "1105",
          liabilityId: LIABILITY_ID,
        }),
      ]),
    );
    await page.route("**/integrations/tars/sessions**", (route) => json(route, []));
    await page.route("**/integrations/tars/sessions/stream", (route) =>
      route.fulfill({
        status: 200,
        headers: {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache",
        },
        body: ": ping\n\n",
      }),
    );
    await page.goto("/en/integrations/tars");
    await expect(page.getByTestId("salik-panel")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("salik-balance")).not.toHaveText("—");
    await expect(page.getByTestId("salik-feed-trips")).toContainText("1");
    await page.getByTestId("salik-feed-trips").click();
    await expect(page.getByTestId("salik-row").first()).toBeVisible();
    await page.getByTestId("salik-row").first().getByRole("button").first().click();
    await expect(
      page.getByTestId("salik-row-details").getByTestId("salik-financial-link"),
    ).toContainText("Customer liability");
    await shot(page, "en-desktop-salik-linkage");

    await page.route(new RegExp(`/contracts/${CONTRACT_ID}(?:\\?.*)?$`), (route) =>
      json(route, {
        id: CONTRACT_ID,
        contractNumber: "1105",
        status: "REVIEW",
        vehicleId: 11,
        customerId: 1,
        createdByUserId: 1,
        assignedEmployeeUserId: null,
        priceType: "DAILY",
        rentalDays: 2,
        durationValue: 2,
        durationUnit: "DAY",
        agreedAmount: 800,
        currency: "AED",
        collectionMode: "ELECTRONIC",
        startAt: "2026-12-19T08:00:00.000Z",
        endAt: "2026-12-21T08:00:00.000Z",
        termsVersion: "v1",
        snapshot: null,
        activatedAt: "2026-12-19T08:00:00.000Z",
        closedAt: null,
        renterDataEditedAt: null,
        createdAt: "2026-12-19T07:00:00.000Z",
        updatedAt: "2026-12-20T08:00:00.000Z",
        company: COMPANY,
        vehicle: { id: 11, displayName: "Nissan Sunny", plateNumber: "A 1105", operationalStatus: "rented" },
        customer: { id: 1, name: "Omar Ali", mobile: null },
        payment: null,
        carOutHandover: {
          status: "COMPLETED",
          mileageOut: 10,
          fuelOut: "F",
          damageOut: [],
          notes: null,
          photoEvidence: {
            required: 0,
            completed: 0,
            missing: [],
            complete: true,
            ready: true,
            photos: [],
          },
          actualHandoverAt: "2026-12-19T08:00:00.000Z",
        },
        carInHandover: {
          status: "NOT_STARTED",
          mileageIn: null,
          fuelIn: null,
          damageIn: [],
          notes: null,
          photoEvidence: {
            required: 0,
            completed: 0,
            missing: [],
            complete: true,
            ready: true,
            photos: [],
          },
        },
        carOut: null,
        carIn: null,
        reconciliation: {
          id: "recon-1",
          status: "DRAFT",
          lines: [],
          totals: {
            damages: 0,
            fuel: 0,
            late: 0,
            salik: 2050,
            salikToll: 800,
            salikParking: 1250,
            violations: 0,
            other: 0,
            finalAmount: 2050,
          },
          chargesTotal: 2050,
          finalAmount: 2050,
        },
        renewals: [],
        actions: {
          canGenerateRentalLink: false,
          canConfirmPayment: false,
          canCarOut: false,
          canGenerateReturnLink: false,
          canCarIn: true,
          canReconcile: true,
          canClose: false,
          canRenew: false,
          canRegisterDeferredRoadCharge: false,
        },
        roadLiabilitySignals: {
          hasSalikGpsSignal: false,
          salikGpsSignalCount: 0,
          unconfirmedSalikGpsSignalCount: 0,
          latestSalikGpsSignalAt: null,
        },
        postCloseReceivables: { count: 0, openAmount: 0, items: [] },
        deferredReconciliationCharges: [],
        roadLiabilityFinance: {
          outstandingTollAmount: 800,
          outstandingParkingAmount: 1250,
          outstandingViolationAmount: 0,
          outstandingTotal: 2050,
          items: [
            {
              id: LIABILITY_ID,
              type: "SALIK_TOLL",
              occurredAt: "2026-12-20T08:15:00.000Z",
              officialAmount: 600,
              customerChargeAmount: 800,
              collectionStatus: "OPEN",
              destination: "DIRECT_COLLECTION",
              postClose: false,
              settled: false,
            },
            {
              id: PARKING.id,
              type: "SALIK_PARKING",
              occurredAt: "2026-12-20T09:00:00.000Z",
              officialAmount: 1250,
              customerChargeAmount: 1250,
              collectionStatus: "OPEN",
              destination: null,
              postClose: false,
              settled: false,
            },
          ],
        },
      }),
    );
    await page.route(/\/contracts\/?(\?.*)?$/, (route) =>
      json(
        route,
        [
          {
            id: CONTRACT_ID,
            contractNumber: "1105",
            status: "REVIEW",
            vehicleId: 11,
            vehicleName: "Nissan Sunny",
            plateNumber: "A 1105",
            customerId: 1,
            customerName: "Omar Ali",
            priceType: "DAILY",
            rentalDays: 2,
            durationValue: 2,
            durationUnit: "DAY",
            agreedAmount: 800,
            currency: "AED",
            startAt: "2026-12-19T08:00:00.000Z",
            endAt: "2026-12-21T08:00:00.000Z",
            createdAt: "2026-12-19T07:00:00.000Z",
            hasSalikGpsSignal: false,
            actions: { canCarOut: false, canCarIn: false, canReconcile: true },
            carOutStatus: "COMPLETED",
            company: COMPANY,
          },
        ],
        { page: 1, pageSize: 20, total: 1, totalPages: 1 },
      ),
    );
    await page.route(`**/contracts/${CONTRACT_ID}/reconciliation`, (route) =>
      json(route, {
        contract: {
          contractId: CONTRACT_ID,
          contractNumber: "1105",
          status: "REVIEW",
          vehicle: { id: 11, displayName: "Nissan Sunny", plateNumber: "A 1105" },
        },
        custody: {
          mileageOut: 12000,
          mileageIn: 12340,
          mileageDifference: 340,
          fuelOut: "F",
          fuelIn: "3/4",
          fuelDifference: 1,
        },
        imagePairs: [],
        lines: [
          {
            id: "line-toll",
            type: "SALIK",
            description: "Salik toll",
            amount: 800,
            roadLiabilityId: LIABILITY_ID,
            externalReference: "TRIP-1105",
            officialAmountSnapshot: 600,
            adjustmentAmount: 200,
            adjustmentReason: null,
          },
          {
            id: "line-park",
            type: "SALIK_PARKING",
            description: "Salik parking",
            amount: 1250,
            roadLiabilityId: PARKING.id,
            externalReference: "PARK-1105",
            officialAmountSnapshot: 1250,
            adjustmentAmount: 0,
            adjustmentReason: null,
          },
        ],
        roadLiabilities: {
          attached: [
            {
              id: LIABILITY_ID,
              type: "SALIK_TOLL",
              occurredAt: "2026-12-20T08:15:00.000Z",
              officialAmount: 600,
              adminFee: 200,
              customerCharge: 800,
              collectionStatus: "OPEN",
              externalReference: "TRIP-1105",
              attached: true,
              reconciliationLineId: "line-toll",
            },
            {
              id: PARKING.id,
              type: "SALIK_PARKING",
              occurredAt: "2026-12-20T09:00:00.000Z",
              officialAmount: 1250,
              adminFee: 0,
              customerCharge: 1250,
              collectionStatus: "OPEN",
              externalReference: "PARK-1105",
              attached: true,
              reconciliationLineId: "line-park",
            },
          ],
          available: [],
        },
        totals: {
          damages: 0,
          fuel: 0,
          late: 0,
          other: 0,
          salik: 2050,
          salikToll: 800,
          salikParking: 1250,
          violations: 0,
          finalAmount: 2050,
        },
        reconciliation: {
          id: "recon-1",
          approvedAt: null,
          finalizedAt: null,
          finalizedByUserId: null,
          settledAt: null,
          settled: false,
        },
        paymentLink: { active: false, expiresAt: null },
        collection: { paymentStatus: null, paymentMethod: null },
        outstandingRenewals: [],
        outstandingRenewalAmount: 0,
        reconciliationChargesAmount: 2050,
        settlementAmountDue: 2050,
      }),
    );
    await page.goto("/en/contracts");
    const row = page.locator("[data-testid=contracts-table] tbody tr").first();
    await expect(row).toBeVisible({ timeout: 30_000 });
    await row.click();
    await expect(page.getByTestId("contract-road-liability-finance")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("contract-road-liability-finance")).toContainText("AED 20.50");
    await shot(page, "en-desktop-contract-finance");
    await page.getByTestId("contract-detail").getByRole("button", { name: /^(Reconciliation|المطابقة)$/ }).click();
    await expect(page.getByTestId("reconciliation-summary")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("reconciliation-road-liabilities")).not.toContainText("No Salik or traffic violations attached.");
    await expect(page.getByTestId("reconciliation-summary")).toContainText("AED 8.00");
    await expect(page.getByTestId("reconciliation-summary")).toContainText("AED 12.50");
    await expect(page.getByTestId("reconciliation-final-amount")).toContainText("AED 20.50");
    await page.getByTestId("reconciliation-summary").scrollIntoViewIfNeeded();
    await shot(page, "en-desktop-reconciliation");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId("reconciliation-final-amount")).toContainText("AED 20.50");
    await shot(page, "en-390-reconciliation");
  });

  test("English desktop, Arabic mobile, empty error pagination and Salik company states", async ({ page }) => {
    await login(page, "en");
    await mockWorkspace(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/en/violations");
    await expect(page.getByTestId("road-liability-row").first()).toBeVisible({ timeout: 60_000 });
    await shot(page, "en-desktop-1440-workspace");
    await page.locator(`[data-testid="road-liability-row"][data-liability-id="${LIABILITY_ID}"]`).click();
    await expect(page.getByTestId("road-liability-detail")).toBeVisible();
    await shot(page, "en-desktop-drawer");
    await page.getByTestId("road-liability-charge-increase").click();
    await expect(page.getByTestId("road-liability-charge-dialog")).toBeVisible();
    await shot(page, "en-desktop-adjust-dialog");

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/ar/violations");
    await expect(page.getByTestId("road-liabilities-summary")).toContainText("AED 20.50");
    await expect(page.getByTestId("road-liability-card").first()).toBeVisible();
    await shot(page, "ar-390-workspace-loaded");
    await page.getByTestId("road-liabilities-queue-exceptions").click();
    await expect(page.getByTestId("salik-exceptions-panel")).toBeVisible();
    await expect(page.getByTestId("salik-exceptions-panel")).toContainText("تعذّر تحديد العقد المرتبط");
    await shot(page, "ar-390-exceptions");
    await page.getByTestId("road-liabilities-queue-all").click();
    await page.getByTestId("road-liability-card").first().click();
    await expect(page.getByTestId("road-liability-detail")).toBeVisible();
    await shot(page, "ar-390-drawer");
    await page.getByTestId("road-liability-charge-increase").click();
    await expect(page.getByTestId("road-liability-charge-dialog")).toBeVisible();
    await shot(page, "ar-390-adjust-dialog");

    await page.unroute("**/road-liabilities?**");
    await page.unroute("**/road-liabilities/summary**");
    await page.route("**/road-liabilities/summary**", (route) => json(route, summaryFor(null, true)));
    await page.route("**/road-liabilities?**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/summary") || url.pathname.includes("/exceptions")) {
        await route.fallback();
        return;
      }
      await json(route, [], { page: 1, pageSize: 20, total: 0, totalPages: 0 });
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/en/violations");
    await expect(page.getByTestId("road-liabilities-empty")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("road-liabilities-summary")).toContainText("AED 0.00");
    await expect(page.getByTestId("road-liabilities-summary")).not.toContainText("AED 20.50");
    await shot(page, "en-desktop-empty");

    await page.unroute("**/road-liabilities?**");
    await page.route("**/road-liabilities?**", (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "INTERNAL", message: "failed" } }),
      }),
    );
    await page.goto("/en/violations");
    await expect(page.getByTestId("road-liabilities-screen")).toBeVisible({ timeout: 60_000 });
    await shot(page, "en-desktop-error");

    await page.unroute("**/road-liabilities?**");
    await page.route("**/road-liabilities?**", async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/summary") || url.pathname.includes("/exceptions")) {
        await route.fallback();
        return;
      }
      const pageNo = Number(url.searchParams.get("page") ?? "1");
      await json(route, [listItem({ id: `${LIABILITY_ID.slice(0, -1)}${pageNo}` })], {
        page: pageNo,
        pageSize: 20,
        total: 45,
        totalPages: 3,
      });
    });
    await page.goto("/en/violations");
    await expect(page.getByTestId("road-liabilities-pagination")).toBeVisible({ timeout: 60_000 });
    await shot(page, "en-desktop-paginated");

    await page.route("**/integrations/tars/salik**", (route) =>
      json(route, [
        salikSnapshot({
          ingestEnabled: false,
          attachEnabled: false,
          linkStatus: "integration_disabled",
          contractId: null,
          contractNumber: null,
          liabilityId: null,
        }),
        {
          companyId: 2,
          code: "UNIQUE",
          status: "STALE",
          lastSuccessAt: "2026-12-19T08:00:00.000Z",
          snapshot: { feeds: { trips: { checked: "2026-12-19T08:00:00.000Z", rows: [] } } },
          financialIntegration: { ingestEnabled: true, attachEnabled: true, links: [] },
        },
      ]),
    );
    await page.route("**/integrations/tars/sessions**", (route) => json(route, []));
    await page.route("**/integrations/tars/sessions/stream", (route) =>
      route.fulfill({
        status: 200,
        headers: {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache",
        },
        body: ": ping\n\n",
      }),
    );
    await page.goto("/en/integrations/tars");
    await expect(page.getByTestId("salik-panel")).toBeVisible({ timeout: 60_000 });
    await page.getByTestId("salik-company-UNIQUE").click();
    await shot(page, "en-desktop-salik-company-switch");
    await page.getByTestId("salik-company-ELITE").click();
    await expect(page.getByTestId("salik-balance")).not.toHaveText("—");
    await page.getByTestId("salik-feed-trips").click();
    await expect(page.getByTestId("salik-row").first()).toBeVisible();
    await page.getByTestId("salik-row").first().getByRole("button").first().click();
    await expect(
      page.getByTestId("salik-row-details").getByTestId("salik-financial-link"),
    ).toContainText("Financial integration disabled");
    await shot(page, "en-desktop-salik-disabled");
  });

  test("restricted employee cannot open the violations workspace", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await login(page, "en", {
      email: process.env.PLAYWRIGHT_RESTRICTED_EMAIL ?? "tars-restricted@diamond.test",
      password: process.env.PLAYWRIGHT_RESTRICTED_PASSWORD ?? "Diamond123!",
    });
    await page.goto("/en/dashboard");
    await expect(page.getByRole("link", { name: "Violations & Salik" })).toHaveCount(0);
    await page.goto("/en/violations");
    await expect(page.getByTestId("road-liabilities-denied")).toBeVisible({ timeout: 60_000 });
    await shot(page, "en-desktop-restricted");
  });
});
