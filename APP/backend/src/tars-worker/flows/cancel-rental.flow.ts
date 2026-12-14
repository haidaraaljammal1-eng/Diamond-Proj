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

export async function runCancelRentalFlow(job: TarsPortalJob, ctx: PortalFlowContext) {
  const flow = await resolveTarsFlowContext(job, ctx);
  if (!flow.ok) return { result: {}, errorCode: flow.errorCode };
  const { page, baseUrl, selectors, dryRun } = flow;
  const q = flowQuery(job);
  const rentalDid = String(q.externalRentalDid ?? job.externalRentalDid ?? "");
  const contractNumber = String(q.contractNumber ?? job.contractNumber ?? "");

  try {
    await page.goto(
      `${baseUrl}/contract?flow=cancel&externalRentalDid=${encodeURIComponent(rentalDid)}&contractNumber=${encodeURIComponent(contractNumber)}`,
      { waitUntil: "domcontentloaded", timeout: 30_000 },
    );
    if (contractNumber) await page.locator(selector(selectors, "contractNumber")).fill(contractNumber);
    if (dryRun) {
      const stopped = await dryRunStopBeforeSubmit(page, `${job.id}-cancel-dry-${job.attempt}`, ctx);
      return { result: { dryRun: true }, evidenceKey: stopped.evidenceKey, errorCode: stopped.errorCode };
    }
    const armed = await armExternalMutation(ctx, job, "CANCEL", contractNumber || null);
    if (armed === "UNKNOWN_OUTCOME") return { result: {}, errorCode: armed };
    await clickSelector(page, selector(selectors, "cancelRentalSubmit"));
    if(process.env.DIAMOND_INSTANCE)await page.locator('body[data-synthetic-receipt="cancel"]').waitFor({timeout:5000});
    return { result: { externalRentalDid: rentalDid, cancelled: true, contractNumber } };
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
