import type { Locator, Page } from "playwright";

/** Resolves discovery selector strings (CSS or compact Playwright recipe) to locators. */
export function portalLocator(page: Page, spec: string): Locator {
  if (spec.startsWith("role:")) {
    const parts = spec.slice("role:".length).split("|");
    const role = parts[0] ?? "";
    const name = parts[1] ?? "";
    const exact = parts[2] === "exact";
    return page.getByRole(role as Parameters<Page["getByRole"]>[0], { name, exact });
  }
  if (spec.startsWith("placeholder:")) {
    return page.getByPlaceholder(spec.slice("placeholder:".length));
  }
  if (spec.startsWith("text:")) {
    const pattern = spec.slice("text:".length);
    return page.getByText(new RegExp(pattern));
  }
  if (spec.startsWith("testid:")) {
    return page.getByTestId(spec.slice("testid:".length));
  }
  return page.locator(spec);
}