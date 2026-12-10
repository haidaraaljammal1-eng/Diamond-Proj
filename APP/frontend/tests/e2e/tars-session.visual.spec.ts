import { test, expect } from "@playwright/test";

test.describe("Tars session UI (mocked API)", () => {
  test("banner and OTP card render", async ({ page }) => {
    await page.route("**/integrations/tars/sessions", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: [
            {
              companyId: 2,
              companyCode: "ELITE",
              companyName: "Elite Motors",
              portal: "TARS",
              sessionStatus: "WAITING_OTP",
              sessionExpiresAt: null,
              lastLoginAt: null,
              lastFailureCode: null,
              enabled: true,
              dryRun: false,
              credentialsConfigured: true,
              loginUsername: "portal",
              passwordHint: "****",
              loginOtpExpiresAt: new Date(Date.now() + 120_000).toISOString(),
              activeLoginJobId: "00000000-0000-0000-0000-000000000001",
            },
          ],
        }),
      });
    });
    await page.route("**/integrations/tars/sessions/stream", async (route) => route.abort());

    await page.goto("/en/integrations/tars");
    await expect(page.getByText("Enter portal login OTP")).toBeVisible();
  });
});