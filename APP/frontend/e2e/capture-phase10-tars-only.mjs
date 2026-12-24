import { mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { fullOk } from "./salik-gallery-fixtures.mjs";

const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3100";
const outDir = path.join(process.cwd(), "e2e/.phase10-gallery-out");
const storageStatePath = path.join(process.cwd(), "e2e/.auth/salik-monitor.json");

function session(partial) {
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

let sessionPayload = [
  session({ companyId: 1, companyCode: "ELITE", portal: "TARS", sessionStatus: "ACTIVE", lastLoginAt: "2026-12-19T08:00:00.000Z", sessionExpiresAt: "2026-12-19T18:00:00.000Z" }),
  session({ companyId: 1, companyCode: "ELITE", portal: "SALIK" }),
  session({ companyId: 2, companyCode: "UNIQUE", portal: "TARS", sessionStatus: "LOGGED_OUT" }),
  session({ companyId: 2, companyCode: "UNIQUE", portal: "SALIK" }),
];

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  storageState: existsSync(storageStatePath) ? storageStatePath : undefined,
});
const page = await context.newPage();
await mkdir(outDir, { recursive: true });

await page.route(/integrations\/tars\/salik\/?(\?.*)?$/, async (route) => {
  await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: fullOk }) });
});
await page.route(/integrations\/tars\/sessions\/?(\?.*)?$/, async (route) => {
  const rows = sessionPayload.map((row) =>
    row.sessionStatus === "WAITING_OTP"
      ? { ...row, loginOtpExpiresAt: new Date(Date.now() + 600_000).toISOString() }
      : row,
  );
  await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: rows }) });
});

await page.goto(`${baseURL}/en/integrations/tars`, { waitUntil: "domcontentloaded", timeout: 120_000 });
await page.getByTestId("integrations-workspace").waitFor({ timeout: 120_000 });
await page.getByTestId("workspace-tab-tars").click();
await page.getByTestId("tars-workspace").waitFor({ timeout: 120_000 });
await page.screenshot({ path: path.join(outDir, "en-1440-tars-elite.png"), fullPage: false });

await browser.close();
console.log("tars elite captured");