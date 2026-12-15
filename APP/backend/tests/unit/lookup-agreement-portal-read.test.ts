import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { searchAgreementsOnPage } from "src/tars-worker/flows/lookup-agreement.portal-read";
import { TARS_PORTAL_SELECTORS } from "src/tars-worker/selectors/tars.selectors";

const fixture = fs.readFileSync(
  path.join(__dirname, "../fixtures/tars-portal-rentals-list/single-active.html"),
  "utf8",
);

test("portal read resolves unique agreement from sanitized fixture", async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.setContent(fixture, { waitUntil: "domcontentloaded" });
  const selectors = {
    ...TARS_PORTAL_SELECTORS,
    contractListReceipt: ".receipt",
  };
  const read = await searchAgreementsOnPage({
    page,
    selectors,
    agreement: "00123",
    companyId: 1,
    companyLegalName: "Elite Car Rental LLC",
  });
  await browser.close();
  assert.equal(read.kind, "matches");
  if (read.kind !== "matches") return;
  assert.equal(read.matches.length, 1);
  assert.equal(read.matches[0]?.did, "opaque-did-abc");
  assert.equal(read.matches[0]?.receipt, "REF-9");
  assert.equal(read.matches[0]?.active, true);
});

test("unverified receipt selector returns unresolved evidence", async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.setContent(fixture, { waitUntil: "domcontentloaded" });
  const read = await searchAgreementsOnPage({
    page,
    selectors: TARS_PORTAL_SELECTORS,
    agreement: "00123",
    companyId: 1,
    companyLegalName: "Elite Car Rental LLC",
  });
  await browser.close();
  assert.equal(read.kind, "unresolved");
  if (read.kind === "unresolved") {
    assert.ok(read.missing.includes("contractListReceipt"));
  }
});