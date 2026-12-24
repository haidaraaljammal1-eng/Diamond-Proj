import type { Page, Download, Locator } from "playwright";
import { SALIK_DOM as dom } from "./selectors";
import {
  approved,
  correctAccount,
  money,
  normalize,
  parseLabeledOutstandingTotal,
  parseTotalCount,
  pending,
  portal,
  login,
  tableRow,
} from "./parse";
import { ensureChecked, waitForParkingResults, waitForTripFilter } from "./controls";
import type { RecordRow } from "../../modules/integrations/tars-portal/salik/read-model";

const MAX_LOAD_MORE = 24;
const MAX_PENDING = 2000;
const MAX_PARKING = 2000;

export async function readAccountIdentity(page: Page, expected: string) {
  const info = page.locator(dom.auth.accountInfo);
  await info.first().waitFor({ state: "visible" });
  const text = await info.first().innerText();
  if (!correctAccount(text, expected)) throw Error("ACCOUNT_MISMATCH");
}

export async function readBalanceFils(page: Page): Promise<number | undefined> {
  const node = page.locator(dom.auth.balance).first();
  if (!(await node.count())) return undefined;
  const text = await node.innerText();
  return money(text);
}

export async function loginIfNeeded(page: Page, username: string, password: string) {
  if (new URL(page.url()).origin !== login) return;
  if (
    await page
      .locator('iframe[src*="captcha" i],input[autocomplete="one-time-code"]')
      .count()
  ) {
    throw Error("STAFF_NEEDED");
  }
  await page.locator(dom.auth.username).fill(username);
  await page.locator(dom.auth.password).fill(password);
  await page.locator(dom.auth.submit).click();
  await page.waitForURL((u) => u.origin === portal, { timeout: 20_000 });
}

async function readDownload(download: Download): Promise<Buffer> {
  if (!approved(download.url())) throw Error("UNEXPECTED_DOWNLOAD");
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const b of stream) {
    size += b.length;
    if (size > 5_242_880) throw Error("EXPORT_SIZE");
    chunks.push(Buffer.isBuffer(b) ? b : Buffer.from(b));
  }
  return Buffer.concat(chunks);
}

function parkingTable(container: Locator): Locator {
  return container.locator("table").first();
}

export async function extractTollTrips(
  page: Page,
  account: string,
  rangeDays: 7 | 30,
): Promise<{ count: number; file: string }> {
  await page.goto(portal + dom.paths.tripsList, { waitUntil: "domcontentloaded", timeout: 18_000 });
  await readAccountIdentity(page, account);
  const form = page.locator(dom.trips.form);
  await form.waitFor({ state: "visible" });
  await ensureChecked(form.locator(rangeDays === 7 ? dom.trips.range7d : dom.trips.range30d));
  await form.locator(dom.trips.tripType).selectOption("1");
  await ensureChecked(form.locator(dom.trips.allVehicles));
  await form.locator(dom.trips.submit).click();
  await waitForTripFilter(page, form);
  const count = parseTotalCount(await page.locator(dom.trips.totalCount).innerText());
  await page.locator(dom.trips.container).locator(dom.trips.table).waitFor({ state: "visible" });
  const excel = page
    .locator(dom.trips.excelExport)
    .filter({ hasText: "Excel", visible: true });
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 25_000 }),
    excel.click(),
  ]);
  try {
    const buf = await readDownload(download);
    return { count, file: buf.toString("base64") };
  } finally {
    await download.delete().catch(() => {});
  }
}

export async function extractPendingTolls(page: Page, account: string): Promise<RecordRow[]> {
  await page.goto(portal + dom.paths.tripsPending, { waitUntil: "domcontentloaded", timeout: 18_000 });
  await readAccountIdentity(page, account);
  const container = page.locator(dom.pending.container);
  await container.waitFor({ state: "visible" });

  let paginationCount = 0;
  for (let i = 0; i < MAX_LOAD_MORE; i++) {
    const more = page.locator(dom.pending.loadMore);
    if (!(await more.isVisible().catch(() => false))) break;
    const before = await container.locator("tr.open").count();
    await more.click();
    paginationCount++;
    await container
      .locator("tr.open")
      .nth(before)
      .waitFor({ state: "attached", timeout: 8_000 })
      .catch(() => {});
    const after = await container.locator("tr.open").count();
    if (after <= before) break;
  }

  const table = container.locator(dom.pending.table);
  if (!(await table.count())) throw Error("TABLE_MISSING");
  const openRows = table.locator("tbody tr.open:not(.international-plates)");
  const total = await openRows.count();
  if (total > MAX_PENDING) throw Error("INCOMPLETE");

  const items: RecordRow[] = [];
  for (let i = 0; i < total; i++) {
    const main = openRows.nth(i);
    const drop = main.locator("+ tr.table-drop");
    if (!(await drop.count())) throw Error("CARD_LAYOUT");
    const blob = normalize(`${await main.innerText()} ${await drop.innerText()}`);
    items.push(pending(blob));
  }

  const totalNode = container.locator(dom.pending.totalOutstanding).first();
  if (await totalNode.count()) {
    const expectedTotal = parseLabeledOutstandingTotal(await totalNode.innerText());
    const sum = items.reduce((acc, r) => acc + (r.due ?? r.amount), 0);
    if (items.length && sum !== expectedTotal) throw Error("OUTSTANDING_MISMATCH");
  }
  void paginationCount;
  return items;
}

async function expandParkingRowIfNeeded(row: Locator, drop: Locator) {
  const detailText = normalize((await drop.innerText().catch(() => "")) || "");
  if (detailText.includes("رقم العملية")) return;
  const toggle = row.locator("button.opena");
  if (await toggle.count()) await toggle.click();
}

export async function extractParking(
  page: Page,
  account: string,
  rangeDays: 7 | 30,
): Promise<RecordRow[]> {
  await page.goto(portal + dom.paths.tripsParking, { waitUntil: "domcontentloaded", timeout: 18_000 });
  await readAccountIdentity(page, account);
  const form = page.locator(dom.parking.form);
  await form.waitFor({ state: "visible" });
  const container = page.locator(dom.parking.container);
  const fingerprint = await container.locator("tbody").first().innerText().catch(() => "");
  await ensureChecked(form.locator(rangeDays === 7 ? dom.parking.range7d : dom.parking.range30d));
  await form.locator(dom.parking.tripType).selectOption("");
  await ensureChecked(form.locator(dom.parking.allVehicles));
  await form
    .getByRole("button", { name: "تصنيف", exact: true })
    .or(form.locator('button[type="submit"]'))
    .first()
    .click();
  const table = await waitForParkingResults(container, fingerprint);

  let paginationCount = 0;
  for (let i = 0; i < MAX_LOAD_MORE; i++) {
    const more = page.locator(dom.parking.loadMore);
    if (!(await more.isVisible().catch(() => false))) break;
    const before = await table.locator("tbody tr.open").count();
    await more.click();
    paginationCount++;
    await table
      .locator("tbody tr.open")
      .nth(before)
      .waitFor({ state: "attached", timeout: 8_000 })
      .catch(() => {});
    const after = await table.locator("tbody tr.open").count();
    if (after <= before) break;
  }

  const opens = table.locator("tbody tr.open");
  const total = await opens.count();
  if (total > MAX_PARKING) throw Error("CHECK_TABLE");
  if (!total) {
    const bodyText = normalize(await container.innerText());
    if (/لا توجد|لا يوجد/.test(bodyText)) return [];
    throw Error("TABLE_UNVERIFIED");
  }
  const headers = await table.locator("thead th").allInnerTexts();
  const items: RecordRow[] = [];

  for (let i = 0; i < total; i++) {
    const row = opens.nth(i);
    const drop = row.locator("+ tr.trips-table-drop");
    await expandParkingRowIfNeeded(row, drop);
    const date = normalize(await row.locator("th span").innerText().catch(() => ""));
    const duration = normalize(await row.locator("td").nth(0).innerText().catch(() => ""));
    const plate = normalize(await row.locator("span.number").innerText().catch(() => ""));
    const provider = normalize(await row.locator("td").nth(2).innerText().catch(() => ""));
    const area = normalize(await row.locator("td").nth(3).innerText().catch(() => ""));
    const amountText = normalize(
      await row.locator(".amount-row .BoldText").innerText().catch(() => ""),
    );
    const outstanding = normalize(
      await row.locator('[id="outstandingAmount"]').innerText().catch(() => ""),
    );
    const detail = (await drop.innerText().catch(() => "")) || "";
    const values = [date, duration, plate, provider, area, amountText, outstanding];
    items.push(tableRow(headers, values, detail, true));
  }
  void paginationCount;
  return items;
}

export type ViolationsOutcome =
  | { status: "unverified"; rows: RecordRow[]; reason?: string }
  | { status: "empty"; rows: RecordRow[] }
  | { status: "rows"; rows: RecordRow[] };

export async function extractViolations(page: Page, account: string): Promise<ViolationsOutcome> {
  await page.goto(portal + dom.paths.violations, { waitUntil: "domcontentloaded", timeout: 18_000 });
  await readAccountIdentity(page, account);
  const form = page.locator(dom.violations.form);
  await form.locator(dom.violations.showPaid).check({ force: true }).catch(() => {});
  await form.locator(dom.violations.submit).click();
  const results = page.locator(dom.violations.results);
  await results.waitFor({ state: "visible" });
  const loader = page.locator(dom.violations.loader);
  if (await loader.count()) {
    await loader.waitFor({ state: "hidden", timeout: 30_000 }).catch(() => {
      throw Error("LOADER_TIMEOUT");
    });
  }

  const table = results.locator("table:visible");
  if (!(await table.count())) {
    const text = normalize(await results.innerText());
    if (/لا توجد مخالفات|لا يوجد مخالفات/.test(text)) return { status: "empty", rows: [] };
    return { status: "unverified", rows: [], reason: "UNVERIFIED_LAYOUT" };
  }
  const bodyRows = table.locator("tbody tr").filter({ has: table.locator("td:nth-child(3)") });
  const total = await bodyRows.count();
  if (!total) {
    const text = normalize(await results.innerText());
    if (/لا توجد مخالفات|لا يوجد مخالفات/.test(text)) return { status: "empty", rows: [] };
    return { status: "unverified", rows: [], reason: "UNVERIFIED_LAYOUT" };
  }
  if (
    await results
      .locator('[rel=next]:visible,.pagination:visible,[aria-busy=true]:visible')
      .count()
  ) {
    throw Error("VERIFY_PAGES");
  }
  const headers = await table.locator("thead th").allInnerTexts();
  const items: RecordRow[] = [];
  for (let i = 0; i < total; i++) {
    const row = bodyRows.nth(i);
    const values = await row.locator("td").allInnerTexts();
    const detail = await row.innerText();
    items.push(tableRow(headers, values, detail, false));
  }
  return { status: "rows", rows: items };
}