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
import { rentalClosePath, resolvePortalProfile } from "src/tars-worker/portal-profile";
import { resolvePortalBaseUrl } from "src/modules/integrations/tars-portal/portal-base-url";
import { loadPortalAccountView } from "src/tars-worker/portal-flow-runtime";
import {
  fillRealCloseContract,
  submitRealCloseContract,
  vehicleReturnConfirmedUndamaged,
} from "src/tars-worker/flows/close-contract.real";
import { manualTarsPause } from "src/tars-worker/flows/create-rental.real";
import { fuelLevelToEighths } from "src/modules/integrations/tars/tars-create-rental.payload";
import { loadPortalWizardConfig } from "src/tars-worker/portal-wizard-config";
import { MissingInput } from "src/tars-worker/field-adapters";

export async function runSettleRentalFlow(job: TarsPortalJob, ctx: PortalFlowContext) {
  const account = await loadPortalAccountView(ctx, job.companyId, job.portal);
  const hinted = resolvePortalBaseUrl(
    account?.companyCode ?? "",
    (job.payload as { portalBaseUrl?: string } | null)?.portalBaseUrl,
  );
  if (hinted && resolvePortalProfile(hinted)?.kind === "real") {
    return {
      result: { portalAction: "none", closeMappedTo: "RETURN_RENTAL" },
      errorCode: "PORTAL_CLOSE_MAPPED_TO_RETURN",
    };
  }
  const flow = await resolveTarsFlowContext(job, ctx);
  if (!flow.ok) return { result: {}, errorCode: flow.errorCode };
  const { page, baseUrl, selectors, dryRun } = flow;
  const profile = resolvePortalProfile(baseUrl);
  const q = flowQuery(job);
  const rentalDid = String(job.externalRentalDid ?? q.externalRentalDid ?? "");

  if (profile?.kind === "real") {
    try {
      if (!rentalDid) return { result: {}, errorCode: "PORTAL_INPUT_INCOMPLETE" };
      if (!vehicleReturnConfirmedUndamaged(q))
        return manualTarsPause("VEHICLE_DAMAGE_MANUAL_CLOSE");
      const wizard = await loadPortalWizardConfig(ctx, job.companyId, job.portal);
      if (!wizard.rentalLocationLabel) {
        return {
          result: { missing: ["rentalLocation"], phase: "SETTLE" },
          pauseInput: { stage: "MISSING_INPUT" },
        };
      }
      const checkInAt = String(q.occurredAt ?? q.checkInAt ?? "");
      const odometer = String(q.mileageIn ?? q.odometer ?? "");
      const fuel = fuelLevelToEighths(String(q.fuelIn ?? q.fuelLevel ?? ""));
      if (!checkInAt || !odometer || fuel === null) {
        return { result: {}, errorCode: "PORTAL_INPUT_INCOMPLETE" };
      }
      await page.goto(new URL(rentalClosePath(rentalDid), baseUrl).href, {
        waitUntil: "domcontentloaded",
        timeout: 30_000,
      });
      const ready = await fillRealCloseContract(page, selectors, {
        rentalLocationLabel: wizard.rentalLocationLabel,
        checkInAt,
        odometer,
        fuelEighths: fuel,
        undamaged: true,
      });
      if (ready === "manual") return manualTarsPause("VEHICLE_DAMAGE_MANUAL_CLOSE");
      if (dryRun) {
        const stopped = await dryRunStopBeforeSubmit(page, `${job.id}-settle-dry-${job.attempt}`, ctx);
        return { result: { dryRun: true }, evidenceKey: stopped.evidenceKey, errorCode: stopped.errorCode };
      }
      const armed = await armExternalMutation(ctx, job, "SETTLE", job.contractNumber);
      if (armed === "UNKNOWN_OUTCOME") return { result: {}, errorCode: armed };
      await submitRealCloseContract(page, selectors);
      return {
        result: {
          externalRentalDid: rentalDid,
          settled: true,
          portalClose: true,
          reconciliation: "PENDING_LIVE_ACCEPTANCE",
        },
      };
    } catch (error) {
      if (error instanceof MissingInput) {
        return {
          result: { missing: [error.message], phase: "SETTLE" },
          pauseInput: { stage: "MISSING_INPUT" },
        };
      }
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
    if (process.env.DIAMOND_INSTANCE)
      await page.locator('body[data-synthetic-receipt="settle"]').waitFor({ timeout: 5000 });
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