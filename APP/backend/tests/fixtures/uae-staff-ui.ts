import { chromium } from "playwright";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import type { PrismaClient } from "@prisma/client";
import { hashPassword } from "src/lib/security/password";

// Optional full browser leg for the isolated packaged-chain harness.
// The real NextAuth and staff routes use a disposable operator without manage.
export async function staffBrowser(db: PrismaClient, company: number) {
  const base = "http://127.0.0.1:56960";
  const email = randomUUID() + "@example.invalid",
    password = randomUUID() + "Z3!";
  const user = await db.user.create({
    data: { email, status: "ACTIVE", name: "QA Operator", passwordHash: await hashPassword(password) },
  });
  const role = await db.role.create({ data: { key: "qa_" + Date.now(), name: "Synthetic operator" } });
  const key = "tars.operate";
  const perm = await db.permission.upsert({
    where: { key },
    update: {},
    create: { key, category: "tars", description: key },
  });
  await db.rolePermission.create({ data: { roleId: role.id, permissionId: perm.id } });
  await db.userRole.create({ data: { userId: user.id, roleId: role.id } });
  process.env.TARS_OPERATOR_COMPANIES = JSON.stringify({ [user.id]: [company] });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route("**/*", (route) =>
      new URL(route.request().url()).origin === base ? route.continue() : route.abort(),
    );
    const login = await page.request.post(base + "/api/dev/tars-visual-e2e-session", {
      data: { email, password },
      maxRedirects: 0,
      timeout: 60000,
    });
    assert.equal(login.status(), 200);
    const sessions = base + "/backend-api/integrations/tars/sessions";
    const loaded = page.waitForResponse((r) => r.url() === sessions, { timeout: 75000 });
    await page.goto(base + "/en/integrations/tars", { timeout: 75000, waitUntil: "domcontentloaded" });
    const result = await loaded;
    assert.equal(result.status(), 200);
    const { data } = await result.json();
    assert.ok(
      data.length &&
        data.every(
          (row: { companyId: number; loginUsername?: string }) =>
            row.companyId === company && !row.loginUsername,
        ),
    );
    return {
      async submit() {
        const input = page.locator("input[inputmode=numeric]");
        await input.waitFor({ state: "visible", timeout: 35000 });
        await page.getByText("SMS ***00", { exact: true }).waitFor();
        assert.equal(await input.count(), 1);
        await input.fill("123456");
        const ack = page.waitForResponse((r) => r.url() === sessions + "/" + company + "/TARS/otp");
        await input.locator("..").locator("button").click();
        assert.equal((await ack).status(), 200);
        await input.waitFor({ state: "hidden", timeout: 20000 });
        await page.getByText("Active", { exact: true }).first().waitFor({ timeout: 35000 });
        console.log(
          "PASS protected NextAuth staff handoff through Fastify to packaged worker and active session",
        );
      },
      close: () => browser.close(),
    };
  } catch (e) {
    await browser.close();
    throw e;
  }
}
