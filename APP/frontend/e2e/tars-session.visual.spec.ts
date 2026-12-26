import { test, expect, type Page } from "@playwright/test";

const email = process.env.PLAYWRIGHT_LOGIN_EMAIL ?? "admin@diamond.test";
const password = process.env.PLAYWRIGHT_LOGIN_PASSWORD ?? "Diamond123!";

async function waitForBrowserAccessToken(page: Page): Promise<void> {
  await page.waitForFunction(
    async () => {
      const res = await fetch("/api/auth/session", { credentials: "include", cache: "no-store" });
      if (!res.ok) return false;
      const session = (await res.json()) as { accessToken?: string } | null;
      return Boolean(session?.accessToken);
    },
    undefined,
    { timeout: 60_000 },
  );
}

async function mockEventStreams(page: Page) {
  await page.route("**/tars/stream", (route) =>
    route.fulfill({
      status: 200,
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache",
      },
      body: ": ping\n\n",
    }),
  );
  await page.route("**/sessions/stream", (route) =>
    route.fulfill({
      status: 200,
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache",
      },
      body: ": ping\n\n",
    }),
  );
}

async function login(page: Page, landingPath: string) {
  await mockEventStreams(page);
  const session = (await page.request.get("/api/auth/session").then((r) => r.json())) as {
    user?: { email?: string };
  } | null;
  if (!session?.user?.email) {
    await page.goto(landingPath);
    if (page.url().includes("/login")) {
      await page.locator("#email").waitFor({ state: "visible", timeout: 30_000 });
      await page.locator("#email").fill(email);
      await page.locator("#password").fill(password);
      await page.getByRole("button", { name: /دخول|login|sign in/i }).click();
      await page.waitForURL((url) => !url.pathname.includes("/login"), { timeout: 60_000 });
    }
  }
  if (!page.url().includes(landingPath)) await page.goto(landingPath);
  await waitForBrowserAccessToken(page);
}

test.describe("Tars session UI (seeded portal state)", () => {
  test("banner and OTP card render", async ({ page }) => {
    await login(page, "/en/integrations/tars");
    await page.getByTestId("workspace-tab-tars").click();
    await expect(page.getByText("Enter portal login OTP")).toHaveCount(1, { timeout: 60_000 });
    await expect(page.getByText("Enter portal login OTP").first()).toBeVisible();
  });
});
