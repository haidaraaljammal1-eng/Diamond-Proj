import { test, expect, type Page } from "@playwright/test";

const email = process.env.PLAYWRIGHT_LOGIN_EMAIL ?? "admin@diamond.test";
const password = process.env.PLAYWRIGHT_LOGIN_PASSWORD ?? "Diamond123!";

async function login(page: Page, landingPath: string) {
  await page.goto(landingPath);
  if (!page.url().includes("/login")) return;
  await page.locator("#email").waitFor({ state: "visible", timeout: 30_000 });
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: /دخول|login|sign in/i }).click();
  await page.waitForURL((url) => !url.pathname.includes("/login"), { timeout: 60_000 });
  if (!page.url().includes(landingPath)) await page.goto(landingPath);
}

test.describe("Tars session UI (mocked API)", () => {
  test("banner and OTP card render", async ({ page }) => {
    await page.route("**/backend-api/integrations/tars/sessions", async (route) => {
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
    await page.route("**/backend-api/integrations/tars/sessions/stream", async (route) => route.abort());

    await login(page, "/en/integrations/tars");
    await expect(page.getByText("Enter portal login OTP")).toBeVisible();
  });
});