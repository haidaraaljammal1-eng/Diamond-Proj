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
import { resolvePortalProfile } from "src/tars-worker/portal-profile";

export async function runReturnRentalFlow(job: TarsPortalJob, ctx: PortalFlowContext) {
  const flow = await resolveTarsFlowContext(job, ctx);
  if (!flow.ok) return { result: {}, errorCode: flow.errorCode };
  const { page, baseUrl, selectors, dryRun } = flow;
  const profile = resolvePortalProfile(baseUrl);
  const q = flowQuery(job);

  if (profile?.kind === "real") {
    try {
      return {
        result: {
          externalRentalDid: job.externalRentalDid ?? q.externalRentalDid ?? null,
          portalCloseDeferred: true,
          closeAt: "SETTLE_RENTAL",
        },
      };
    } finally {
      await page.close().catch(() => undefined);
    }
  }

  const rentalDid = job.externalRentalDid ?? String(q.externalRentalDid ?? "");
  const mileage = String(q.mileageIn ?? q.odometer ?? "");
  const fuel = String(q.fuelIn ?? "");

  try {
    await page.goto(
      `${baseUrl}/contract?flow=return&externalRentalDid=${encodeURIComponent(rentalDid)}`,
      { waitUntil: "domcontentloaded", timeout: 30_000 },
    );
    if (mileage) await page.locator(selector(selectors, "returnOdometer")).fill(mileage);
    if (fuel) await page.locator(selector(selectors, "returnFuel")).fill(fuel);
    if (dryRun) {
      const stopped = await dryRunStopBeforeSubmit(page, `${job.id}-return-dry-${job.attempt}`, ctx);
      return { result: { dryRun: true }, evidenceKey: stopped.evidenceKey, errorCode: stopped.errorCode };
    }
    const armed = await armExternalMutation(ctx, job, "RETURN", job.contractNumber);
    if (armed === "UNKNOWN_OUTCOME") return { result: {}, errorCode: armed };
    await clickSelector(page, selector(selectors, "returnRentalSubmit"));
    if (process.env.DIAMOND_INSTANCE)
      await page.locator('body[data-synthetic-receipt="return"]').waitFor({ timeout: 5000 });
    return { result: { externalRentalDid: rentalDid, returned: true } };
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