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
import { fuelLevelToEighths } from "src/modules/integrations/tars/tars-create-rental.payload";
import { loadPortalWizardConfig } from "src/tars-worker/portal-wizard-config";
import {
  portalConfirmationReady,
  realMutationPermitted,
} from "src/modules/integrations/tars/uae-policy";
import { manualTarsPause } from "src/tars-worker/flows/create-rental.real";
import {
  fillRealCloseContract,
  submitRealCloseContract,
  vehicleReturnConfirmedUndamaged,
} from "src/tars-worker/flows/close-contract.real";
import { MissingInput } from "src/tars-worker/field-adapters";

/** Canonical external TARS close — RETURN_RENTAL with Car-In data (staff-initiated). */
export async function runReturnRentalFlow(job: TarsPortalJob, ctx: PortalFlowContext) {
  const q = flowQuery(job);
  if (!vehicleReturnConfirmedUndamaged(q)) {
    return manualTarsPause("VEHICLE_DAMAGE_MANUAL_CLOSE");
  }

  const flow = await resolveTarsFlowContext(job, ctx);
  if (!flow.ok) return { result: {}, errorCode: flow.errorCode };
  const { page, baseUrl, selectors, dryRun } = flow;
  const profile = resolvePortalProfile(baseUrl);
  const rentalDid = String(job.externalRentalDid ?? q.externalRentalDid ?? "");

  if (profile?.kind === "real") {
    const deviceId = ctx.boundDeviceId ?? "";
    if (!realMutationPermitted(job.companyId, deviceId, job.kind, job.payload) || !portalConfirmationReady()) {
      return {
        result: { closeMappedTo: "RETURN_RENTAL", tarsActive: true },
        errorCode: "REAL_MUTATION_NOT_AUTHORIZED",
      };
    }
    try {
      if (!rentalDid) return { result: {}, errorCode: "PORTAL_INPUT_INCOMPLETE" };
      const wizard = await loadPortalWizardConfig(ctx, job.companyId, job.portal);
      if (!wizard.rentalLocationLabel) {
        return {
          result: { missing: ["rentalLocation"], phase: "RETURN" },
          pauseInput: { stage: "MISSING_INPUT" },
        };
      }
      const checkInAt = String(q.occurredAt ?? q.checkInAt ?? "");
      const odometer = String(q.mileageIn ?? q.odometer ?? "");
      const fuel = fuelLevelToEighths(String(q.fuelIn ?? q.fuelLevel ?? ""));
      if (!checkInAt || !odometer || fuel === null) {
        return {
          result: { missing: ["mileageIn", "fuelIn"], phase: "RETURN" },
          pauseInput: { stage: "MISSING_INPUT" },
        };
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
        const stopped = await dryRunStopBeforeSubmit(
          page,
          `${job.id}-return-dry-${job.attempt}`,
          ctx,
        );
        return { result: { dryRun: true }, evidenceKey: stopped.evidenceKey, errorCode: stopped.errorCode };
      }
      const armed = await armExternalMutation(ctx, job, "RETURN", job.contractNumber);
      if (armed === "UNKNOWN_OUTCOME") return { result: {}, errorCode: armed };
      await submitRealCloseContract(page, selectors);
      return {
        result: {
          externalRentalDid: rentalDid,
          returned: true,
          portalClose: true,
          closeMappedTo: "RETURN_RENTAL",
        },
      };
    } catch (error) {
      if (error instanceof MissingInput) {
        return {
          result: { missing: [error.message], phase: "RETURN" },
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

  if (!rentalDid) {
    return {
      result: { missing: ["externalRentalDid"], phase: "RETURN" },
      pauseInput: { stage: "MISSING_INPUT" },
    };
  }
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