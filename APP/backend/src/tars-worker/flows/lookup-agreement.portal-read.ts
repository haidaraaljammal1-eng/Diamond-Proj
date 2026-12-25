import type { Page } from "playwright";
import { didFromPortalHref } from "src/modules/integrations/tars/uae-policy";
import { portalLocator } from "src/tars-worker/portal-locator";
import { requireSelector } from "src/tars-worker/selectors/load";
import type { PortalSelectors } from "src/tars-worker/selectors/types";
import { humanPause } from "src/tars-worker/browser/pacing";
import { rowContainsExactAgreement } from "src/tars-worker/flows/lookup-agreement.match";

export type AgreementListMatch = {
  company: number;
  agreement: string;
  did: string;
  receipt: string;
  active: boolean;
};

export type PortalAgreementReadResult =
  | { kind: "matches"; matches: AgreementListMatch[] }
  | { kind: "no_match" }
  | { kind: "ambiguous"; count: number }
  | { kind: "unresolved"; missing: string[]; note?: string }
  | { kind: "company_unverified" };

const RENTAL_LINK = 'a[href*="/apps/business/en/rentals/B2C:"]';

function isPlaceholderSelector(spec: string): boolean {
  return !spec || spec === "PLACEHOLDER_PENDING_SCREENSHOTS";
}

function contractStatusFromRowText(rowText: string): boolean | null {
  const lower = rowText.toLowerCase();
  if (/\bactive\b/.test(lower)) return true;
  if (/\bclosed\b/.test(lower) || /\bcomplete\b/.test(lower)) return false;
  return null;
}

/** Parse list rows after search — no navigation into edit/close/submit flows. */
export async function searchAgreementsOnPage(input: {
  page: Page;
  selectors: PortalSelectors;
  agreement: string;
  companyId: number;
  companyLegalName: string;
}): Promise<PortalAgreementReadResult> {
  const searchKey = "contractSearch";
  const searchSpec = requireSelector(input.selectors, searchKey);
  if (isPlaceholderSelector(searchSpec)) {
    return { kind: "unresolved", missing: [searchKey] };
  }
  const search = portalLocator(input.page, searchSpec);
  if ((await search.count()) !== 1) {
    return { kind: "unresolved", missing: [searchKey], note: "search_not_unique" };
  }
  await search.fill("");
  await humanPause();
  await search.fill(input.agreement);
  await humanPause();
  await search.press("Enter");
  await humanPause();

  const links = input.page.locator(RENTAL_LINK);
  try {
    await links.first().waitFor({ state: "attached", timeout: 12_000 });
  } catch {
    if ((await links.count()) === 0) return { kind: "no_match" };
  }

  const name = input.companyLegalName.trim();
  if (name) {
    const body = await input.page.locator("body").innerText();
    if (!body.includes(name)) return { kind: "company_unverified" };
  }

  const count = await links.count();
  if (count === 0) return { kind: "no_match" };

  const receiptKey = "contractListReceipt";
  const receiptSpec = input.selectors[receiptKey];
  const receiptVerified = typeof receiptSpec === "string" && !isPlaceholderSelector(receiptSpec);
  if (!receiptVerified) {
    return { kind: "unresolved", missing: [receiptKey], note: "receipt_selector_unverified" };
  }

  const matches: AgreementListMatch[] = [];
  for (let i = 0; i < count; i += 1) {
    const link = links.nth(i);
    const href = await link.getAttribute("href");
    if (!href) continue;
    const did = didFromPortalHref(href.startsWith("http") ? href : `https://tars.invalid${href}`);
    if (!did) continue;
    const row = link.locator("xpath=ancestor::tr[1]");
    const rowText =
      (await row.count()) > 0
        ? await row.innerText()
        : await link.evaluate((el) => {
            type Node = { innerText?: string; textContent?: string | null;
              closest?: (selector: string) => Node | null; parentElement?: Node | null };
            const node = el as Node;
            const text = (n: Node) => n.innerText ?? n.textContent ?? "";
            return node.closest?.("tr") ? text(node.closest("tr")!) : node.parentElement ? text(node.parentElement) : "";
          });
    if (!rowContainsExactAgreement(rowText, input.agreement)) continue;

    const active = contractStatusFromRowText(rowText);
    if (active === null) {
      return { kind: "unresolved", missing: ["contractListStatus"], note: "status_not_recognized" };
    }

    const receiptCell = row.locator(portalLocator(input.page, receiptSpec));
    const receipt =
      (await receiptCell.count()) > 0 ? (await receiptCell.innerText()).trim() : "";
    if (!receipt) {
      return { kind: "unresolved", missing: [receiptKey], note: "receipt_empty" };
    }

    matches.push({
      company: input.companyId,
      agreement: input.agreement,
      did,
      receipt,
      active,
    });
  }

  if (matches.length === 0) return { kind: "no_match" };
  if (matches.length > 1) return { kind: "ambiguous", count: matches.length };
  return { kind: "matches", matches };
}