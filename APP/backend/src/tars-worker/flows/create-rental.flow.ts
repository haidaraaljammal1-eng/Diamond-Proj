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
import { createPortalJobQueue } from "src/modules/integrations/tars-portal/portal-job.queue";
import { consumeJobRenterOtp } from "src/modules/integrations/tars-portal/portal-renter-otp";

const OTP_WAIT_MS = 3 * 60_000;
const OTP_POLL_MS = 2_000;

async function waitForRenterOtp(prisma: import("@prisma/client").PrismaClient, jobId: string): Promise<string | null> {
  const deadline = Date.now() + OTP_WAIT_MS;
  while (Date.now() < deadline) {
    const code = await consumeJobRenterOtp(prisma, jobId);
    if (code) return code;
    await new Promise((r) => setTimeout(r, OTP_POLL_MS));
  }
  return null;
}

export async function runCreateRentalFlow(
  job: TarsPortalJob,
  ctx: PortalFlowContext,
): Promise<{
  result: Record<string, unknown>;
  evidenceKey?: string;
  errorCode?: string;
  pauseInput?: { stage: string; externalRentalDid?: string | null };
}> {
  const flow = await resolveTarsFlowContext(job, ctx);
  if (!flow.ok) return { result: {}, errorCode: flow.errorCode };
  const { page, prisma, baseUrl, selectors, dryRun } = flow;
  const queue = createPortalJobQueue(prisma);
  const q = flowQuery(job);
  const contractId = String(q.contractId ?? job.contractId ?? "");
  const contractNumber = job.contractNumber ?? String(q.contractNumber ?? "");
  const stage = (job.stage ?? q.stage ?? "OPEN") as string;
  const integration = job.contractId
    ? await prisma.tarsContractIntegration.findUnique({
        where: { contractId: job.contractId },
        select: { externalRentalDid: true },
      })
    : null;
  const existingDid = job.externalRentalDid ?? integration?.externalRentalDid ?? null;

  try {
    const runOpen = stage === "OPEN" && !existingDid;
    const runAttach = stage === "ATTACH_RENTER" || Boolean(existingDid);

    if (runOpen) {
      await page.goto(
        `${baseUrl}/contract?flow=create-open&contractId=${encodeURIComponent(contractId)}&contractNumber=${encodeURIComponent(contractNumber)}`,
        { waitUntil: "domcontentloaded", timeout: 30_000 },
      );
      await page.locator(selector(selectors, "contractNumber")).fill(contractNumber);
      if (dryRun) {
        const stopped = await dryRunStopBeforeSubmit(page, `${job.id}-create-open-dry-${job.attempt}`);
        return { result: { dryRun: true, phase: "OPEN" }, evidenceKey: stopped.evidenceKey, errorCode: stopped.errorCode };
      }
      await clickSelector(page, selector(selectors, "createOpenSubmit"));
      const did = (await page.locator('[data-testid="external-rental-did"]').textContent())?.trim() ?? null;
      if (!did) return { result: {}, errorCode: "PORTAL_UI_CHANGED" };
      return {
        result: { phase: "OPEN", externalRentalDid: did },
        pauseInput: { stage: "OPEN", externalRentalDid: did },
      };
    }

    if (runAttach) {
      const rentalDid = existingDid ?? "";
      await page.goto(
        `${baseUrl}/contract?flow=create-attach&contractId=${encodeURIComponent(contractId)}&externalRentalDid=${encodeURIComponent(rentalDid)}`,
        { waitUntil: "domcontentloaded", timeout: 30_000 },
      );
      const renterMobile = String(q.renterMobile ?? q.customerMobile ?? "");
      const licenseNumber = String(q.licenseNumber ?? "");
      if (renterMobile) await page.locator(selector(selectors, "renterMobile")).fill(renterMobile);
      if (licenseNumber) await page.locator(selector(selectors, "renterLicense")).fill(licenseNumber);

      await clickSelector(page, selector(selectors, "renterOtpRequest"));
      await queue.markWaitingOtp(job.id, ctx.workerId, "RENTER_OTP");
      const code = await waitForRenterOtp(prisma, job.id);
      if (!code) return { result: {}, errorCode: "PORTAL_LOGIN_OTP_TIMEOUT" };

      await page.locator(selector(selectors, "renterOtpInput")).fill(code);
      if (dryRun) {
        const stopped = await dryRunStopBeforeSubmit(page, `${job.id}-create-attach-dry-${job.attempt}`);
        return { result: { dryRun: true, phase: "ATTACH_RENTER" }, evidenceKey: stopped.evidenceKey, errorCode: stopped.errorCode };
      }
      await clickSelector(page, selector(selectors, "createAttachSubmit"));
      const externalReference =
        (await page.locator('[data-testid="external-reference"]').textContent())?.trim() ?? null;
      return {
        result: {
          phase: "ATTACH_RENTER",
          externalRentalDid: rentalDid,
          externalReference,
        },
      };
    }

    return { result: {}, errorCode: "PORTAL_INPUT_INCOMPLETE" };
  } catch {
    return { result: {}, errorCode: "NETWORK_ERROR" };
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