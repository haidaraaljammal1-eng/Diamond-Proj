import { test } from "node:test";
import assert from "node:assert/strict";
import { chromium, type Page } from "playwright";
import { portal } from "../../src/tars-worker/salik/parse";
import {
  extractParking,
  extractPendingTolls,
  extractViolations,
  readAccountIdentity,
  readBalanceFils,
} from "../../src/tars-worker/salik/extract";
import {
  dashboardHtml,
  parkingHtml,
  pendingHtml,
  pendingLoadMoreHtml,
  violationsUnverifiedHtml,
  wrongAccountHtml,
} from "../fixtures/salik-portal/pages";

async function withPage(body: string, path: string, fn: (page: Page) => Promise<void>) {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ locale: "ar-AE", timezoneId: "Asia/Dubai" });
  try {
    await page.route(`${portal}/**`, async (route) => {
      await route.fulfill({ contentType: "text/html; charset=utf-8", body });
    });
    await fn(page);
  } finally {
    await browser.close();
  }
}

test("identity and balance use confirmed header selectors", async () => {
  await withPage(dashboardHtml("1234567"), "/ar/account/dashboard", async (page) => {
    await page.goto(portal + "/ar/account/dashboard", { waitUntil: "domcontentloaded" });
    await readAccountIdentity(page, "1234567");
    assert.equal(await readBalanceFils(page), 630);
  });
});

test("account mismatch fails before reads", async () => {
  await withPage(wrongAccountHtml(), "/ar/account/dashboard", async (page) => {
    await page.goto(portal + "/ar/account/dashboard", { waitUntil: "domcontentloaded" });
    await assert.rejects(() => readAccountIdentity(page, "1234567"), /ACCOUNT_MISMATCH/);
  });
});

test("pending load-more terminates after new rows appear", async () => {
  await withPage(pendingLoadMoreHtml("1234567"), "/ar/account/trips#pending", async (page) => {
    const rows = await extractPendingTolls(page, "1234567");
    assert.equal(rows.length, 2);
    assert.deepEqual(rows.map((r) => r.ref).sort(), ["111", "222"]);
  });
});

test("pending toll pairs and outstanding reconciliation", async () => {
  await withPage(pendingHtml("1234567"), "/ar/account/trips#pending", async (page) => {
    const rows = await extractPendingTolls(page, "1234567");
    assert.equal(rows.length, 2);
    assert.equal(rows[0]?.ref, "111");
    assert.equal(rows[1]?.ref, "222");
    assert.equal(rows[0]?.due, 630);
  });
});

test("parking reads open and drop rows with fils", async () => {
  await withPage(parkingHtml("1234567"), "/ar/account/trips#parking", async (page) => {
    const rows = await extractParking(page, "1234567", 7);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.ref, "4455");
    assert.equal(rows[0]?.amount, 3550);
    assert.equal(rows[0]?.due, 3550);
    assert.equal(rows[0]?.paid, 0);
  });
});

test("violations without verified table stays unverified", async () => {
  await withPage(violationsUnverifiedHtml("1234567"), "/ar/account/violations#list", async (page) => {
    const outcome = await extractViolations(page, "1234567");
    assert.equal(outcome.status, "unverified");
    assert.equal(outcome.rows.length, 0);
  });
});