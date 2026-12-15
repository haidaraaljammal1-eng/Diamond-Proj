// Only for isolated next dev with RBAC_E2E_API_PORT=56961 and TARS_VISUAL_E2E=1.
import { chromium, expect } from "@playwright/test";
import { createServer } from "node:http";
import { randomUUID, randomInt } from "node:crypto";
import { mkdir } from "node:fs/promises";
import assert from "node:assert/strict";
import { resolve } from "node:path";
const dir = resolve(process.argv[2]);
await mkdir(dir, { recursive: true });
const base = "http://127.0.0.1:56960";
const email = "operator@example.invalid",
  password = randomUUID(),
  accessToken = randomUUID();
let row, code, count;
const server = createServer(async (req, res) => {
  const path = req.url.split("?")[0];
  let body = "";
  for await (const chunk of req) body += chunk;
  const send = (data, status = 200) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ data }));
  };
  if (path === "/auth/login" && JSON.parse(body).password === password)
    return send({ requiresTwoFactor: false, accessToken, expiresIn: 3600, refreshToken: randomUUID() });
  if (req.headers.authorization !== "Bearer " + accessToken) return send(null, 401);
  if (path === "/auth/me")
    return send({
      id: 1,
      name: "QA",
      email,
      roles: [{ key: "operator" }],
      permissions: ["tars.operate", "dashboard.read"],
    });
  if (path === "/integrations/tars/sessions") return send([row]);
  if (path === "/integrations/tars/sessions/1/TARS/otp" && req.method === "POST") {
    const input = JSON.parse(body);
    if (input.code !== code || input.challengeId !== row.challengeId || count++) return send(null, 409);
    row.otpState = "verifying";
    return send({ expiresAt: row.loginOtpExpiresAt });
  }
  return send(null, 404);
});
await new Promise((r) => server.listen(56961, "127.0.0.1", r));
let browser;
try {
  browser = await chromium.launch();
  for (const lang of ["en", "ar"]) {
    code = String(randomInt(100000, 1000000));
    count = 0;
    row = {
      maskedDestination: "SMS ***00",
      companyId: 1,
      companyName: lang === "ar" ? "شركة الاختبار" : "Test Company",
      portal: "TARS",
      enabled: true,
      sessionStatus: "WAITING_OTP",
      loginOtpExpiresAt: new Date(Date.now() + 175000).toISOString(),
      otpState: "pending",
      challengeId: randomUUID(),
    };
    const page = await browser.newPage({ viewport: { width: 1360, height: 840 } });
    page.setDefaultTimeout(75000);
    await page.route("**/*", (route) =>
      new URL(route.request().url()).origin === base ? route.continue() : route.abort(),
    );
    const result = await page.request.post(base + "/api/dev/tars-visual-e2e-session", {
      data: { email, password },
    });
    assert.equal(result.status(), 200);
    await page.goto(base + "/" + lang + "/dashboard", { waitUntil: "domcontentloaded" });
    await expect(page.locator("input[inputmode=numeric]")).toHaveCount(1, { timeout: 60000 });
    const url = base + "/" + lang + "/integrations/tars";
    await page.goto(url, { waitUntil: "domcontentloaded" });
    const input = page.locator("input[inputmode=numeric]");
    await expect(input).toBeVisible({ timeout: 60000 });
    await expect(input).toHaveCount(1);
    await expect(page.locator("html")).toHaveAttribute("dir", lang === "ar" ? "rtl" : "ltr");
    await expect(page.getByText("SMS ***00")).toBeVisible();
    await page.screenshot({ path: resolve(dir, "otp-" + lang + ".png") });
    await input.fill(code);
    await input.locator("..").locator("button").click();
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: lang === "ar" ? "بانتظار" : "Waiting for the portal" }),
    ).toBeVisible({ timeout: 15000 });
    assert.equal(count, 1);
    await expect(input).toHaveCount(0);
    row.otpState = "pending";
    row.challengeId = randomUUID();
    row.loginOtpExpiresAt = new Date(Date.now() - 10000).toISOString();
    await page.reload();
    await expect(page.getByText(lang === "ar" ? /انتهى الطلب/ : /request expired/)).toBeVisible({
      timeout: 20000,
    });
    await expect(input).toHaveCount(0);
    row.sessionStatus = "ERROR";
    row.lastFailureCode = "PORTAL_LOGIN_OTP_INVALID";
    await page.reload();
    await expect(page.getByText(lang === "ar" ? /رفضت البوابة/ : /portal rejected/)).toBeVisible({
      timeout: 15000,
    });
    row.lastFailureCode = null;
    row.sessionStatus = "ACTIVE";
    row.challengeId = null;
    await page.reload();
    await expect(page.getByText(row.companyName, { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(input).toHaveCount(0);
    await page.close();
    console.log(lang, "PASS challenge, single submit, verifying, expiry, active");
  }
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
}
