import type { Page, Download } from "playwright";
import { SALIK_DOM as dom } from "./selectors";
import {
  approved,
  correctAccount,
  money,
  normalize,
  parseTotalCount,
  pending,
  portal,
  login,
  tableRow,
} from "./parse";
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

export async function extractTollTrips(
  page: Page,
  account: string,
  rangeDays: 7 | 30,
): Promise<{ count: number; file: string }> {
  await page.goto(portal + dom.paths.tripsList, { waitUntil: "domcontentloaded", timeout: 18_000 });
  await readAccountIdentity(page, account);
  const form = page.locator(dom.trips.form);
  await form.locator(rangeDays === 7 ? dom.trips.range7d : dom.trips.range30d).check();
  await form.locator(dom.trips.tripType).selectOption("1");
  await form.locator(dom.trips.allVehicles).check();
  await form.locator(dom.trips.submit).click();
  await page.locator(dom.trips.totalCount).waitFor({ state: "visible" });
  await page.locator(dom.trips.container).locator(dom.trips.table).waitFor({ state: "visible" });
  const count = parseTotalCount(await page.locator(dom.trips.totalCount).innerText());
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

  for (let i = 0; i < MAX_LOAD_MORE; i++) {
    const more = page.locator(dom.pending.loadMore);
    if (!(await more.isVisible().catch(() => false))) break;
    const before = await container.locator("tr.open").count();
    await more.click();
    await container
      .locator("tr.open")
      .nth(before)
      .waitFor({ state: "attached", timeout: 8_000 })
      .catch(() => {});
    const after = await container.locator("tr.open").count();
    if (after <= before) break;
  }

  const table = container.locator(dom.pending.table);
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
    const expectedTotal = money(await totalNode.innerText());
    const sum = items.reduce((acc, r) => acc + (r.due ?? r.amount), 0);
    if (sum !== expectedTotal) throw Error("OUTSTANDING_MISMATCH");
  }
  return items;
}

async function expandParkingRow(row: ReturnType<Page["locator"]>) {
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
  await form.locator(rangeDays === 7 ? dom.parking.range7d : dom.parking.range30d).check();
  await form.locator(dom.parking.tripType).selectOption("");
  await form.locator(dom.parking.allVehicles).check();
  await form
    .getByRole("button", { name: "تصنيف", exact: true })
    .click();
  const container = page.locator(dom.parking.container);
  await container.locator(dom.parking.table).waitFor({ state: "visible" });

  for (let i = 0; i < MAX_LOAD_MORE; i++) {
    const more = page.locator(dom.parking.loadMore);
    if (!(await more.isVisible().catch(() => false))) break;
    const before = await container.locator("tr.open").count();
    await more.click();
    await container
      .locator("tr.open")
      .nth(before)
      .waitFor({ state: "attached", timeout: 8_000 })
      .catch(() => {});
    const after = await container.locator("tr.open").count();
    if (after <= before) break;
  }

  const table = container.locator(dom.parking.table);
  const opens = table.locator("tbody tr.open");
  const total = await opens.count();
  if (total > MAX_PARKING) throw Error("CHECK_TABLE");
  const headers = await table.locator("thead th").allInnerTexts();
  const items: RecordRow[] = [];

  for (let i = 0; i < total; i++) {
    const row = opens.nth(i);
    await expandParkingRow(row);
    const drop = row.locator("+ tr.trips-table-drop");
  const date = normalize(await row.locator("th span").innerText().catch(() => ""));
    const duration = normalize(await row.locator("td").nth(0).innerText().catch(() => ""));
    const plate = normalize(await row.locator("span.number").innerText().catch(() => ""));
    const provider = normalize(await row.locator("td").nth(2).innerText().catch(() => ""));
    const location = normalize(await row.locator("span.word-wrap").innerText().catch(() => ""));
    const amountText = normalize(
      await row.locator(".amount-row .BoldText").innerText().catch(() => ""),
    );
    const outstanding = normalize(
      await row.locator('[id="outstandingAmount"]').innerText().catch(() => ""),
    );
    const detail = (await drop.innerText().catch(() => "")) || "";
    const values = [date, duration, plate, location, provider, amountText, outstanding];
    items.push(tableRow(headers, values, detail, true));
  }
  return items;
}

export type ViolationsOutcome =
  | { status: "unverified"; rows: RecordRow[] }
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
  await results.locator(dom.violations.loader).waitFor({ state: "hidden", timeout: 30_000 }).catch(() => {});

  const table = results.locator("table:visible");
  if (!(await table.count())) {
    return { status: "unverified", rows: [] };
  }
  const bodyRows = table.locator("tbody tr").filter({ has: table.locator("td:nth-child(3)") });
  const total = await bodyRows.count();
  if (!total) {
    const text = normalize(await results.innerText());
    if (/لا توجد مخالفات|لا يوجد مخالفات/.test(text)) return { status: "empty", rows: [] };
    return { status: "unverified", rows: [] };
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