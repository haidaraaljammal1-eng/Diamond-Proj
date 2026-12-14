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

export async function runSettleRentalFlow(job: TarsPortalJob, ctx: PortalFlowContext) {
  const flow = await resolveTarsFlowContext(job, ctx);
  if (!flow.ok) return { result: {}, errorCode: flow.errorCode };
  const { page, baseUrl, selectors, dryRun } = flow;
  const q = flowQuery(job);
  const rentalDid = job.externalRentalDid ?? String(q.externalRentalDid ?? "");
  const total = String(q.settlementTotal ?? q.totalAmount ?? "");

  try {
    await page.goto(
      `${baseUrl}/contract?flow=settle&externalRentalDid=${encodeURIComponent(rentalDid)}`,
      { waitUntil: "domcontentloaded", timeout: 30_000 },
    );
    if (total) await page.locator(selector(selectors, "settleTotal")).fill(total);
    if (dryRun) {
      const stopped = await dryRunStopBeforeSubmit(page, `${job.id}-settle-dry-${job.attempt}`, ctx);
      return { result: { dryRun: true }, evidenceKey: stopped.evidenceKey, errorCode: stopped.errorCode };
    }
    const armed = await armExternalMutation(ctx, job, "SETTLE", job.contractNumber);
    if (armed === "UNKNOWN_OUTCOME") return { result: {}, errorCode: armed };
    await clickSelector(page, selector(selectors, "settleRentalSubmit"));
    if(process.env.DIAMOND_INSTANCE)await page.locator('body[data-synthetic-receipt="settle"]').waitFor({timeout:5000});
    return { result: { externalRentalDid: rentalDid, settled: true } };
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
