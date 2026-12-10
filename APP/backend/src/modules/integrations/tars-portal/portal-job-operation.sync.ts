import type { PrismaClient, TarsPortalJob } from "@prisma/client";
import { TarsPortalErrorCode } from "src/modules/integrations/tars-portal/tars-portal.errors";

function safeErrorCode(code: string | null | undefined): string {
  const normalized = (code ?? "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, "_")
    .slice(0, 64);
  return normalized || "PROVIDER_ERROR";
}

/**
 * Keeps TarsOperation / integration in sync when a portal job reaches a terminal state.
 */
export async function syncPortalJobToTarsOperation(
  prisma: PrismaClient,
  job: Pick<
    TarsPortalJob,
    "id" | "operationId" | "status" | "errorCode" | "result" | "externalRentalDid"
  >,
): Promise<void> {
  if (!job.operationId) return;
  if (job.status !== "SUCCEEDED" && job.status !== "FAILED") return;

  const operation = await prisma.tarsOperation.findUnique({
    where: { id: job.operationId },
    select: { id: true, status: true, integrationId: true },
  });
  if (!operation || operation.status !== "PENDING_PROVIDER") return;

  const completedAt = new Date();
  const result = (job.result ?? {}) as Record<string, unknown>;
  const externalRentalDid =
    (typeof result.externalRentalDid === "string" ? result.externalRentalDid : null) ??
    job.externalRentalDid ??
    null;
  const externalReference =
    typeof result.externalReference === "string" ? result.externalReference : null;

  if (job.status === "FAILED") {
    const errorCode = safeErrorCode(job.errorCode);
    await prisma.tarsOperation.update({
      where: { id: operation.id },
      data: { status: "FAILED", completedAt, lastErrorCode: errorCode },
    });
    if (errorCode === TarsPortalErrorCode.TARS_DRY_RUN) return;
    return;
  }

  await prisma.$transaction([
    prisma.tarsOperation.update({
      where: { id: operation.id },
      data: {
        status: "SUCCEEDED",
        completedAt,
        externalReference,
        lastErrorCode: null,
      },
    }),
    prisma.tarsContractIntegration.update({
      where: { id: operation.integrationId },
      data: {
        externalRentalDid,
        lastSuccessfulSyncAt: completedAt,
      },
    }),
  ]);
}

/** OPEN phase partial progress — rental DID without completing CREATE_RENTAL. */
export async function syncPortalJobPartialRentalDid(
  prisma: PrismaClient,
  job: Pick<TarsPortalJob, "operationId" | "externalRentalDid">,
): Promise<void> {
  if (!job.operationId || !job.externalRentalDid) return;
  const operation = await prisma.tarsOperation.findUnique({
    where: { id: job.operationId },
    select: { integrationId: true },
  });
  if (!operation) return;
  await prisma.tarsContractIntegration.update({
    where: { id: operation.integrationId },
    data: { externalRentalDid: job.externalRentalDid },
  });
}