import type { Locator } from "playwright";

/** Styled Salik radios/checkboxes: click visible label when input is hidden. */
export async function ensureChecked(control: Locator) {
  if (await control.isChecked().catch(() => false)) return;
  if (await control.isVisible().catch(() => false)) {
    await control.check({ force: true });
    return;
  }
  const id = await control.getAttribute("id");
  if (id) {
    const label = control.page().locator(`label[for="${id}"]`).first();
    if (await label.count()) {
      await label.click();
      if (await control.isChecked().catch(() => false)) return;
    }
  }
  await control.check({ force: true });
}

export async function waitForParkingResults(container: Locator, previousFingerprint: string) {
  const table = container.locator("table").first();
  await table.waitFor({ state: "visible", timeout: 12_000 });
  for (let i = 0; i < 40; i++) {
    const fp = await table.locator("tbody").innerText().catch(() => "");
    const rowCount = await table.locator("tbody tr.open").count();
    if (fp && fp !== previousFingerprint) return table;
    if (rowCount > 0 && i >= 2) return table;
    await container.page().waitForTimeout(250);
  }
  throw Error("FILTER_STALE");
}

export async function waitForTripFilter(page: import("playwright").Page, form: Locator) {
  const before = await page.locator("#total-items-count").innerText().catch(() => "");
  await page.locator("#total-items-count").waitFor({ state: "visible", timeout: 12_000 });
  for (let i = 0; i < 40; i++) {
    const now = await page.locator("#total-items-count").innerText().catch(() => "");
    const tableVisible = await page
      .locator("#trips-container table.toll-trips-table")
      .isVisible()
      .catch(() => false);
    if (tableVisible && now !== before) return;
    await page.waitForTimeout(250);
  }
  await page.locator("#trips-container table.toll-trips-table").waitFor({ state: "visible", timeout: 8_000 });
}