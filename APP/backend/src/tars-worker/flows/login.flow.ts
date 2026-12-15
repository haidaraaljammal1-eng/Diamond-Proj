import type { TarsPortalJob } from "@prisma/client";
import type { PortalFlowContext } from "./flow-context";
import { loadSalikSelectors, loadTarsSelectors } from "../selectors/load";
import { resolvePortalBaseUrl } from "src/modules/integrations/tars-portal/portal-base-url";
import { resolveAcceptancePortalBaseUrl } from "src/modules/integrations/tars/uae-portal-destination";
import { readGrantFromPayload } from "src/modules/integrations/tars/uae-policy";
import { loadPortalAccountView } from "../portal-flow-runtime";
import { ensurePortalSession } from "./session-recovery";
export async function runLoginFlow(job: TarsPortalJob, ctx: PortalFlowContext) {
  const account = await loadPortalAccountView(ctx, job.companyId, job.portal);
  const payload = job.payload as { portalBaseUrl?: string };
  const grant = readGrantFromPayload(job.payload);
  const baseUrl =
    account &&
    (grant?.purpose === "READ_ONLY_ACCEPTANCE"
      ? resolveAcceptancePortalBaseUrl(account.companyCode, grant.origin, payload.portalBaseUrl)
      : resolvePortalBaseUrl(account.companyCode, payload.portalBaseUrl));
  if (!account?.enabled || !baseUrl) return { result: {}, errorCode: "SELECTOR_NOT_CONFIGURED" };
  const session = await ensurePortalSession({
    job,
    ctx,
    account,
    baseUrl,
    selectors: job.portal === "SALIK" ? loadSalikSelectors() : loadTarsSelectors(),
  });
  if (!session.ok) return { result: {}, errorCode: session.errorCode };
  await session.page.close();
  return { result: { session: "active", reused: !session.recovered } };
}
