import type { Locator } from "playwright";
import {
  unpackDocument,
  type DocumentSlot,
  type JobFile,
} from "../modules/integrations/tars/portal-document";
export class MissingInput extends Error {}
export function dubaiFields(iso: string, clock: "12" | "24" = "24") {
  if (
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(iso) ||
    !Number.isFinite(Date.parse(iso))
  )
    throw new MissingInput("agreement");
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Dubai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: clock === "12" ? "h12" : "h23",
    })
      .formatToParts(new Date(iso))
      .map((p) => [p.type, p.value]),
  );
  return {
    date: parts.year + "-" + parts.month + "-" + parts.day,
    time: parts.hour + ":" + parts.minute + (parts.dayPeriod ? " " + parts.dayPeriod : ""),
  };
}
export function calendarDate(value: string) {
  if (
    !/^\d{4}-\d\d-\d\d$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 10) !== value
  )
    throw new MissingInput("calendarDate");
  return value;
}
export async function exactSelect(field: Locator, label: string, key: string) {
  const rows = await field
    .locator("option")
    .evaluateAll((options) =>
      options.map((o) => ({
        name: (o as unknown as { textContent: string }).textContent?.trim(),
        disabled: (o as unknown as { disabled: boolean }).disabled,
      })),
    );
  if (
    rows.filter((o) => o.name === label && !o.disabled).length !== 1 ||
    rows.filter((o) => o.name === label).length !== 1
  )
    throw new MissingInput(key);
  await field.selectOption({ label });
  if ((await field.locator("option:checked").textContent())?.trim() !== label)
    throw new MissingInput(key);
}
export async function exactSearch(field: Locator, options: Locator, value: string) {
  await field.fill(value);
  await options.first().waitFor({ state: "visible" });
  const matches = options.filter({
    hasText: new RegExp("^" + value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$"),
  });
  if ((await matches.count()) !== 1) throw new MissingInput("lookup");
  await matches.click();
  if ((await field.inputValue()) !== value) throw new MissingInput("lookup");
}
export async function exactDatalist(field: Locator, value: string) {
  const count = await field.evaluate(
    (el, label) =>
      Array.from(
        (el as unknown as { list?: { options: Array<{ value: string; disabled: boolean }> } }).list
          ?.options ?? [],
      ).filter((o) => !o.disabled && o.value === label).length,
    value,
  );
  if (count !== 1) throw new MissingInput("customer.country");
  await field.fill(value);
  if ((await field.inputValue()) !== value) throw new MissingInput("customer.country");
}
export async function setDate(field: Locator, value: string) {
  await field.fill(calendarDate(value));
  await field.blur();
  if ((await field.inputValue()) !== value) throw new MissingInput("calendarDate");
}
export async function fillDuplicateByLabel(
  page: { locator: (selector: string) => Locator },
  css: string,
  label: RegExp,
  value: string,
  key: string,
) {
  const all = page.locator(css);
  const count = await all.count();
  let match = -1;
  let hits = 0;
  for (let i = 0; i < count; i += 1) {
    const text = await all.nth(i).evaluate((el) => {
      const node = el as { closest?: (selector: string) => { textContent?: string | null } | null };
      return node.closest?.("label, fieldset, .form-group")?.textContent ?? "";
    });
    if (label.test(text)) {
      hits += 1;
      match = i;
    }
  }
  if (hits !== 1 || match < 0) throw new MissingInput(key);
  await all.nth(match).fill(value);
}

export async function setFuel(field: Locator, n: number) {
  if (!Number.isInteger(n) || n < 1 || n > 8) throw new MissingInput("fuelOutEighths");
  const inputType = await field.getAttribute("type");
  if (inputType === "range") {
    await field.fill(String(n));
    const val = await field.inputValue();
    if (val !== String(n)) throw new MissingInput("fuelOutEighths");
    return;
  }
  await field.fill(String(n));
  if ((await field.inputValue()) !== String(n)) throw new MissingInput("fuelOutEighths");
}

export async function vueMultiselectOption(
  scope: Locator,
  label: string,
  key: string,
  optionsSelector = ".multiselect__content-wrapper .multiselect__option",
) {
  const input = scope.locator("input.multiselect__input, .multiselect input").first();
  await input.click();
  await input.fill(label);
  const options = scope.locator(optionsSelector);
  await options.first().waitFor({ state: "visible" });
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = options.filter({ hasText: new RegExp("^" + escaped + "$") });
  if ((await match.count()) !== 1) throw new MissingInput(key);
  await match.click();
}
export async function uploadFile(
  field: Locator,
  button: Locator,
  chips: Locator,
  file: JobFile,
  expected: { slot: DocumentSlot; contractId: string; jobId: string },
  allowed: readonly string[],
) {
  const buffer = unpackDocument(file, expected, allowed);
  try {
    const before = await chips.count();
    await field.setInputFiles({
      name:
        file.slot +
        (file.mime === "application/pdf" ? ".pdf" : file.mime === "image/png" ? ".png" : ".jpg"),
      mimeType: file.mime,
      buffer,
    });
    await button.click();
    await chips.nth(before).waitFor({ state: "visible", timeout: 5000 });
    if ((await chips.count()) !== before + 1) throw new MissingInput("documents." + file.slot);
  } finally {
    buffer.fill(0);
    await field.setInputFiles([]).catch(() => undefined);
  }
}
