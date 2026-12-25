import type { PrismaClient } from "@prisma/client";
import { buildCancelRentalJobPayload } from "src/modules/integrations/tars/tars-cancel-rental.payload";
import { withTransaction, type Tx } from "src/lib/db/transaction";
import { acquireAdvisoryLock } from "src/lib/db/advisory-lock";
import {
  CONTRACT_LIFECYCLE_LOCK_NS,
  CONTRACT_PAYMENT_LOCK_NS,
  VEHICLE_RENTAL_LOCK_NS,
} from "src/modules/contracts/contracts.constants";
import { contractError } from "src/modules/contracts/contracts.errors";
import { revokeUnusedRentalLinks } from "src/modules/contracts/contracts-links";
import { writeOutboxEvent } from "src/lib/db/outbox";
import { isPortalJobDedupeConflict } from "src/modules/integrations/tars-portal/portal-job.queue";

const IN_FLIGHT_PAYMENT = ["PENDING", "PROCESSING"] as const;
const IN_FLIGHT_ATTEMPT = ["PREPARING", "RECOVERING", "READY"] as const;

const BLOCKING_LIFECYCLE = ["PAID", "ACTIVE", "RETOUT", "REVIEW", "CLOSED"] as const;

async function assertDeletablePrePaymentContract(
  tx: Tx,
  contractId: string,
  expectedVehicleId?: number,
): Promise<{ id: string; vehicleId: number; contractNumber: string; companyId: number }> {
  const contract = await tx.contract.findUnique({
    where: { id: contractId },
    select: {
      id: true,
      status: true,
      vehicleId: true,
      companyId: true,
      contractNumber: true,
      carOut: { select: { id: true } },
      carIn: { select: { id: true } },
      reconciliation: { select: { id: true } },
    },
  });
  if (!contract) throw contractError.notFound();
  if (expectedVehicleId != null && contract.vehicleId !== expectedVehicleId) {
    throw contractError.notFound();
  }
  if (BLOCKING_LIFECYCLE.includes(contract.status as (typeof BLOCKING_LIFECYCLE)[number])) {
    throw contractError.rentalRequestNotCancellable();
  }
  if (!["AWAITING", "FORM", "SIGNED"].includes(contract.status)) {
    throw contractError.rentalRequestNotCancellable();
  }
  if (contract.carOut || contract.carIn || contract.reconciliation) {
    throw contractError.rentalRequestDeleteBlocked();
  }

  const invoiceCount = await tx.invoice.count({ where: { contractId } });
  if (invoiceCount > 0) throw contractError.rentalRequestHasInvoice();

  const confirmed = await tx.contractPayment.findFirst({
    where: { contractId, purpose: "RENTAL", status: "CONFIRMED" },
    select: { id: true },
  });
  if (confirmed) throw contractError.paymentAlreadyConfirmed();

  const inflight = await tx.contractPayment.findFirst({
    where: { contractId, purpose: "RENTAL", status: { in: [...IN_FLIGHT_PAYMENT] } },
    select: { id: true, providerReference: true, status: true },
  });
  if (inflight) throw contractError.paymentInFlight();

  const inflightAttempt = await tx.contractPaymentAttempt.findFirst({
    where: {
      contractPayment: { contractId, purpose: "RENTAL" },
      status: { in: [...IN_FLIGHT_ATTEMPT] },
    },
    select: { id: true },
  });
  if (inflightAttempt) throw contractError.paymentInFlight();

  const ledgerOnContract = await tx.financialLedgerEntry.count({ where: { contractId } });
  if (ledgerOnContract > 0) throw contractError.rentalRequestDeleteBlocked();

  return contract;
}

async function deleteExclusiveAttachments(tx: Tx, attachmentIds: string[]): Promise<void> {
  for (const attachmentId of attachmentIds) {
    const stillLinked =
      (await tx.contractDocument.count({ where: { attachmentId } })) +
      (await tx.officialContractSignature.count({ where: { attachmentId } })) +
      (await tx.contractAcceptance.count({ where: { signatureAttachmentId: attachmentId } })) +
      (await tx.customerDocument.count({ where: { attachmentId } }));
    if (stillLinked > 0) continue;
    await tx.attachment.deleteMany({ where: { id: attachmentId } });
  }
}

async function resolveExternalRentalDidForCancel(
  tx: Tx,
  contractId: string,
): Promise<string | null> {
  const integration = await tx.tarsContractIntegration.findUnique({
    where: { contractId },
    select: { externalRentalDid: true },
  });
  if (integration?.externalRentalDid) return integration.externalRentalDid;

  const pausedJob = await tx.tarsPortalJob.findFirst({
    where: {
      contractId,
      kind: "CREATE_RENTAL",
      status: { in: ["WAITING_INPUT", "QUEUED"] },
    },
    orderBy: { updatedAt: "desc" },
    select: { externalRentalDid: true, result: true },
  });
  if (pausedJob?.externalRentalDid) return pausedJob.externalRentalDid;
  if (pausedJob?.result && typeof pausedJob.result === "object" && !Array.isArray(pausedJob.result)) {
    const did = (pausedJob.result as { externalRentalDid?: string }).externalRentalDid;
    if (did?.trim()) return did.trim();
  }
  return null;
}

async function cancelPendingCreatePortalJobs(tx: Tx, contractId: string): Promise<void> {
  await tx.tarsPortalJob.updateMany({
    where: {
      contractId,
      kind: "CREATE_RENTAL",
      status: { in: ["QUEUED", "WAITING_INPUT", "FAILED"] },
    },
    data: {
      status: "FAILED",
      errorCode: "RENTAL_REQUEST_CANCELLED",
      lockedBy: null,
      lockedAt: null,
      heartbeatAt: null,
    },
  });
}

async function enqueueTarsCancelIfNeeded(
  tx: Tx,
  contract: { id: string; contractNumber: string; companyId: number },
): Promise<void> {
  const running = await tx.tarsPortalJob.findFirst({
    where: {
      contractId: contract.id,
      kind: "CREATE_RENTAL",
      status: { in: ["RUNNING", "WAITING_OTP"] },
    },
    select: { id: true },
  });
  if (running) throw contractError.rentalRequestNotCancellable();

  const externalRentalDid = await resolveExternalRentalDidForCancel(tx, contract.id);
  await cancelPendingCreatePortalJobs(tx, contract.id);

  const succeededCreate = await tx.tarsOperation.findFirst({
    where: { contractId: contract.id, operationType: "CREATE_RENTAL", status: "SUCCEEDED" },
    select: { id: true },
  });
  if (!externalRentalDid && !succeededCreate) return;

  const integration = await tx.tarsContractIntegration.upsert({
    where: { contractId: contract.id },
    update: {},
    create: { contractId: contract.id },
  });
  const inFlightCancel = await tx.tarsOperation.findFirst({
    where: {
      contractId: contract.id,
      operationType: "CANCEL_RENTAL",
      status: { in: ["SUBMITTING", "PENDING_PROVIDER", "PROCESSING", "PENDING"] },
    },
    select: { id: true },
  });
  if (inFlightCancel) return;

  const payload = buildCancelRentalJobPayload({
    companyId: contract.companyId,
    contractId: contract.id,
    contractNumber: contract.contractNumber,
    externalRentalDid,
    reason: "PENDING_RENTAL_DELETE",
  });

  try {
    const job = await tx.tarsPortalJob.create({
      data: {
        companyId: contract.companyId,
        portal: "TARS",
        kind: "CANCEL_RENTAL",
        dedupeKey: `CANCEL_RENTAL:${contract.id}:${contract.contractNumber}`,
        contractId: null,
        contractNumber: contract.contractNumber,
        externalRentalDid,
        payload,
      },
    });
    const priorCancel = await tx.tarsOperation.count({
      where: { contractId: contract.id, operationType: "CANCEL_RENTAL" },
    });
    const operation = await tx.tarsOperation.create({
      data: {
        integrationId: integration.id,
        contractId: contract.id,
        operationType: "CANCEL_RENTAL",
        status: "PENDING_PROVIDER",
        providerRequestId: job.id,
        attemptNumber: priorCancel + 1,
        startedAt: new Date(),
      },
    });
    await tx.tarsPortalJob.update({
      where: { id: job.id },
      data: { operationId: operation.id },
    });
  } catch (error) {
    if (!isPortalJobDedupeConflict(error)) throw error;
  }
}

async function deletePendingRentalRequestInTx(
  tx: Tx,
  contractId: string,
  expectedVehicleId?: number,
): Promise<{ contractId: string; vehicleId: number; contractNumber: string }> {
  await acquireAdvisoryLock(tx, CONTRACT_PAYMENT_LOCK_NS, `RENTAL:${contractId}`);
  await acquireAdvisoryLock(tx, CONTRACT_LIFECYCLE_LOCK_NS, contractId);

  const contract = await assertDeletablePrePaymentContract(tx, contractId, expectedVehicleId);
  await enqueueTarsCancelIfNeeded(tx, {
    id: contract.id,
    contractNumber: contract.contractNumber,
    companyId: contract.companyId,
  });
  await acquireAdvisoryLock(tx, VEHICLE_RENTAL_LOCK_NS, contract.vehicleId);

  await revokeUnusedRentalLinks(tx, contractId);

  const attachmentIds = new Set<string>();
  const docs = await tx.contractDocument.findMany({
    where: { contractId },
    select: { attachmentId: true },
  });
  for (const doc of docs) {
    if (doc.attachmentId) attachmentIds.add(doc.attachmentId);
  }
  const signatures = await tx.officialContractSignature.findMany({
    where: { contractId },
    select: { attachmentId: true },
  });
  for (const sig of signatures) attachmentIds.add(sig.attachmentId);

  await tx.drivingLicenseExtraction.deleteMany({ where: { contractId } });
  await tx.passportExtraction.deleteMany({ where: { contractId } });
  await tx.drivingLicenseVerification.deleteMany({ where: { contractId } });
  await tx.officialContractSignature.deleteMany({ where: { contractId } });
  await tx.contractDocument.deleteMany({ where: { contractId } });
  await tx.contractAcceptance.deleteMany({ where: { contractId } });
  await tx.officialContractReviewDraft.deleteMany({ where: { contractId } });

  const payments = await tx.contractPayment.findMany({
    where: { contractId },
    select: { id: true },
  });
  for (const payment of payments) {
    await tx.contractPaymentAllocation.deleteMany({ where: { contractPaymentId: payment.id } });
    await tx.contractPaymentAttempt.deleteMany({ where: { contractPaymentId: payment.id } });
    await tx.contractPaymentOffSessionAttempt.deleteMany({ where: { contractPaymentId: payment.id } });
  }
  await tx.contractPayment.deleteMany({ where: { contractId } });
  await tx.contractCardPaymentMethod.deleteMany({ where: { contractId } });
  await tx.contractLink.deleteMany({ where: { contractId } });

  await deleteExclusiveAttachments(tx, [...attachmentIds]);

  await tx.contract.delete({ where: { id: contractId } });

  await writeOutboxEvent(tx, {
    eventType: "contract.rental_request_deleted",
    aggregateType: "contract",
    aggregateId: contractId,
    dedupeKey: `contract.rental_request_deleted:${contractId}`,
    payload: { contractId, contractNumber: contract.contractNumber, vehicleId: contract.vehicleId },
  });

  return {
    contractId,
    vehicleId: contract.vehicleId,
    contractNumber: contract.contractNumber,
  };
}

export function createPendingRentalRequestDeleteService(prisma: PrismaClient) {
  return {
    deletePendingRentalRequest(
      contractId: string,
      options: { expectedVehicleId?: number } = {},
    ) {
      return withTransaction(prisma, (tx) =>
        deletePendingRentalRequestInTx(tx, contractId, options.expectedVehicleId),
      );
    },
  };
}
