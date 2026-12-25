import { reconcileAgreement } from "src/modules/integrations/tars/uae-policy";
import { resolveAcceptancePortalBaseUrl } from "src/modules/integrations/tars/uae-portal-destination";
import { loadTarsSelectors } from "src/tars-worker/selectors/load";
import { loadPortalAccountView } from "src/tars-worker/portal-flow-runtime";
import { ensurePortalSession } from "src/tars-worker/flows/session-recovery";
import {
  searchAgreementsOnPage,
  type PortalAgreementReadResult,
} from "src/tars-worker/flows/lookup-agreement.portal-read";

import type {
  AgreementLookupFlowResult,
  PortalAgreementLookupInput,
} from "./lookup-agreement.lookup-types";

const RENTALS_PATH = "/apps/business/en/rentals";

function mapPortalRead(read: PortalAgreementReadResult, companyId: number, agreement: string): AgreementLookupFlowResult {
  switch (read.kind) {
    case "no_match":
      return { status: "NO_MATCH" };
    case "ambiguous":
      return { status: "AMBIGUOUS_MATCH", count: read.count };
    case "unresolved":
      return { status: "UNRESOLVED_EVIDENCE", missing: read.missing, note: read.note };
    case "company_unverified":
      return { status: "COMPANY_UNVERIFIED" };
    case "matches": {
      const sole = read.matches[0];
      if (sole && !sole.active) {
        return { status: "ALREADY_CLOSED", did: sole.did, receipt: sole.receipt };
      }
      return reconcileAgreement(companyId, agreement, read.matches);
    }
    default:
      return { status: "UNKNOWN_OUTCOME" };
  }
}

/** Office acceptance engine — Playwright read-only portal lookup. */
export async function portalAgreementLookup(
  input: PortalAgreementLookupInput,
): Promise<AgreementLookupFlowResult> {
  const account = await loadPortalAccountView(input.ctx, input.job.companyId, input.job.portal);
  const baseUrl =
    account &&
    resolveAcceptancePortalBaseUrl(
      account.companyCode,
      input.grant.origin,
      input.payload.portalBaseUrl,
    );
  if (!account?.enabled || !baseUrl) return { status: "DESTINATION_MISMATCH" };

  const selectors = loadTarsSelectors();
  const session = await ensurePortalSession({
    job: input.job,
    ctx: input.ctx,
    account,
    baseUrl,
    selectors,
  });
  if (!session.ok) return { status: "AUTH_FAILED", errorCode: session.errorCode };

  try {
    await session.page.goto(new URL(RENTALS_PATH, baseUrl).href, {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    });
    const read = await searchAgreementsOnPage({
      page: session.page,
      selectors,
      agreement: input.agreement,
      companyId: input.job.companyId,
      companyLegalName: account.legalNameEn,
    });
    return mapPortalRead(read, input.job.companyId, input.agreement);
  } finally {
    await session.page.close().catch(() => undefined);
  }
}

/** Legacy export shape for esbuild bundle introspection — not used at runtime. */
export async function readAgreementMatches(): Promise<never[]> {
  return [];
}