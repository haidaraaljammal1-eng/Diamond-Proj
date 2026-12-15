import type { PortalFlowContext } from "src/tars-worker/flows/flow-context";
import type { TarsPortalKind } from "@prisma/client";

export type PortalWizardConfig = {
  rentalLocationLabel: string | null;
};

function readLabel(raw: unknown): string | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = (raw as Record<string, unknown>).tarsRentalCounter;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export async function loadPortalWizardConfig(
  ctx: PortalFlowContext,
  companyId: number,
  portal: TarsPortalKind,
): Promise<PortalWizardConfig> {
  if (!ctx.prisma) return { rentalLocationLabel: null };
  const account = await ctx.prisma.tarsPortalAccount.findUnique({
    where: { companyId_portal: { companyId, portal } },
    select: { egressConfig: true },
  });
  return { rentalLocationLabel: readLabel(account?.egressConfig) };
}