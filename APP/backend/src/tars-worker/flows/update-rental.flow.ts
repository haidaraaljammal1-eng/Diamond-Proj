import type { TarsPortalJob } from "@prisma/client";
import { saveContextStorage } from "src/tars-worker/browser/context-manager";
import type { PortalFlowContext } from "src/tars-worker/flows/flow-context";
import {
  clickSelector,
  dryRunStopBeforeSubmit,
  flowQuery,
  resolveTarsFlowContext,
  selector,
} from "src/tars-worker/flows/portal-flow.util";
import {
  armExternalMutation,
  portalMutationOutcomeAfterSubmit,
} from "src/modules/integrations/tars-portal/portal-external-mutation";
import { rentalUpdatePath, resolvePortalProfile } from "src/tars-worker/portal-profile";
import { resolvePortalBaseUrl } from "src/modules/integrations/tars-portal/portal-base-url";
import { loadPortalAccountView } from "src/tars-worker/portal-flow-runtime";
import {
  portalConfirmationReady,
  realMutationPermitted,
} from "src/modules/integrations/tars/uae-policy";
import { planRealUpdate } from "src/tars-worker/flows/update-rental.real";
import { loadTarsSelectors } from "src/tars-worker/selectors/load";

export async function runUpdateRentalFlow(job: TarsPortalJob, ctx: PortalFlowContext) {
  const account = await loadPortalAccountView(ctx, job.companyId, job.portal);
  const hinted = resolvePortalBaseUrl(
    account?.companyCode ?? "",
    (job.payload as { portalBaseUrl?: string } | null)?.portalBaseUrl,
  );
  if (hinted && resolvePortalProfile(hinted)?.kind === "real") {
    const rentalDid = job.externalRentalDid ?? "";
    if (!rentalDid || rentalDid === job.contractNumber) {
      return { result: {}, errorCode: "PORTAL_INPUT_INCOMPLETE" };
    }
    try {
      planRealUpdate(flowQuery(job), loadTarsSelectors());
    } catch {
      return { result: {}, errorCode: "SELECTOR_NOT_CONFIGURED" };
    }
    const deviceId = ctx.boundDeviceId ?? "";
    const mutationAllowed = realMutationPermitted(job.companyId, deviceId, job.kind, job.payload);
    if (!mutationAllowed || !portalConfirmationReady()) {
      return {
        result: { preserved: ["customer", "vehicle", "attachments"] },
        errorCode: mutationAllowed
          ? "PORTAL_CONFIRMATION_UNAVAILABLE"
          : "REAL_MUTATION_NOT_AUTHORIZED",
      };
    }
  }
  const flow = await resolveTarsFlowContext(job, ctx);
  if (!flow.ok) return { result: {}, errorCode: flow.errorCode };
  const { page, baseUrl, selectors, dryRun } = flow;
  const profile = resolvePortalProfile(baseUrl);
  const q = flowQuery(job);
  const rentalDid = job.externalRentalDid ?? String(q.externalRentalDid ?? "");
  const endDate = String(q.endDate ?? q.newEndDate ?? "");
  const amount = String(q.agreedAmount ?? q.amount ?? "");

  try {
    const target =
      profile?.kind === "real"
        ? new URL(rentalUpdatePath(rentalDid), baseUrl).href
        : `${baseUrl}/contract?flow=update&externalRentalDid=${encodeURIComponent(rentalDid)}`;
    await page.goto(target, { waitUntil: "domcontentloaded", timeout: 30_000 });
    if (profile?.kind === "real") {
      for (const write of planRealUpdate(q, selectors)) {
        await page.locator(selector(selectors, write.selectorKey)).fill(write.value);
      }
    } else {
      if (endDate) await page.locator(selector(selectors, "rentalEndDate")).fill(endDate);
      if (amount) await page.locator(selector(selectors, "rentalAmount")).fill(amount);
    }
    if (dryRun) {
      const stopped = await dryRunStopBeforeSubmit(page, `${job.id}-update-dry-${job.attempt}`, ctx);
      return { result: { dryRun: true }, evidenceKey: stopped.evidenceKey, errorCode: stopped.errorCode };
    }
    const armed = await armExternalMutation(ctx, job, "UPDATE", job.contractNumber);
    if (armed === "UNKNOWN_OUTCOME") return { result: {}, errorCode: armed };
    await clickSelector(page, selector(selectors, "updateRentalSubmit"));
    if(process.env.DIAMOND_INSTANCE)await page.locator('body[data-synthetic-receipt="update"]').waitFor({timeout:5000});
    return { result: { externalRentalDid: rentalDid, renewed: true } };
  } catch {
    return { result: {}, errorCode: portalMutationOutcomeAfterSubmit(job) };
  } finally {
    try {
      const state = await saveContextStorage(flow.context);
      await ctx.transport.putSession(job.companyId, job.portal, state, ctx.workerId);
    } catch {
      /* session optional */
    }
    await page.close();
  }
}
