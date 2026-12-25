import type { TarsPortalJob } from "@prisma/client";
import type { PortalFlowContext } from "src/tars-worker/flows/flow-context";

/**
 * SETTLE_RENTAL must not submit a second external portal close. Diamond financial
 * settlement stays independent; staff close uses RETURN_RENTAL only.
 */
export async function runSettleRentalFlow(_job: TarsPortalJob, _ctx: PortalFlowContext) {
  return {
    result: { portalAction: "none", closeMappedTo: "RETURN_RENTAL" },
    errorCode: "PORTAL_CLOSE_MAPPED_TO_RETURN",
  };
}