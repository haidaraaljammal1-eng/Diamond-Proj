import type { FastifyInstance } from "fastify";
import type { ContractStatus } from "@prisma/client";
import { acquireAdvisoryLocks } from "src/lib/db/advisory-lock";
import { withTransaction, type Tx } from "src/lib/db/transaction";
import { runIdempotent, fingerprintIdempotentPayload } from "src/lib/db/idempotency";
import { isUniqueViolation } from "src/lib/db/prisma-error";
import {
  CONTRACT_RECONCILE_LOCK_NS,
  ROAD_LIABILITY_CHARGE_LOCK_NS,
} from "src/modules/contracts/contracts.constants";
import { contractError } from "src/modules/contracts/contracts.errors";
import { assertReconciliationLinesEditable } from "src/modules/contracts/contracts-reconciliation";
import { deriveCustomerChargeAdjustment } from "src/modules/contracts/contracts-road-liability-charge";
import {
  buildRoadLiabilityChargeProposal,
  isChargeableRoadLiability,
} from "src/modules/road-liabilities/road-liability.mapper";
import { roadLiabilityNotFoundError } from "src/modules/road-liabilities/road-liability.errors";
import type { ConfirmRoadLiabilityChargeSchema } from "src/modules/contracts/contracts.schema";
import type { z } from "zod";
import type { RoadLiabilityCustomerChargeReview } from "src/modules/road-liabilities/road-liability.schema";
import { persistRoadLiabilityCustomerChargeInTx } from "src/modules/road-liabilities/road-liability-customer-charge.persist";
import { reconciliationTotalsFromLines } from "src/modules/contracts/contracts-road-liability-charge";

type ConfirmInput = z.infer<typeof ConfirmRoadLiabilityChargeSchema>;

function throwChargeAdjustmentError(
  reason: "INVALID_CUSTOMER_CHARGE" | "CUSTOMER_CHARGE_BELOW_OFFICIAL" | "ADJUSTMENT_REASON_REQUIRED",
): never {
  if (reason === "CUSTOMER_CHARGE_BELOW_OFFICIAL") throw contractError.customerChargeBelowOfficial();
  if (reason === "ADJUSTMENT_REASON_REQUIRED") throw contractError.adjustmentReasonRequired();
  throw contractError.invalidCustomerCharge();
}

function destinationForStatus(
  status: ContractStatus,
): "RECONCILIATION" | "POST_CLOSE_RECEIVABLE" | null {
  if (status === "REVIEW") return "RECONCILIATION";
  if (status === "CLOSED") return "POST_CLOSE_RECEIVABLE";
  return null;
}

function lockedFromCharge(charge: {
  destinationType: "RECONCILIATION" | "POST_CLOSE_RECEIVABLE" | "DIRECT_COLLECTION";
  officialAmountSnapshot: number;
  customerChargeAmount: number;
  adjustmentAmount: number;
  adjustmentReason: string | null;
  adjustmentNote: string | null;
  confirmedAt: Date;
  reconciliationLineId: string | null;
  postCloseReceivable: { id: string } | null;
}, canIncrease = false): RoadLiabilityCustomerChargeReview {
  return {
    state: "LOCKED",
    destination: charge.destinationType,
    officialAmount: charge.officialAmountSnapshot,
    currency: "AED",
    suggestedCustomerChargeAmount: charge.customerChargeAmount,
    minimumCustomerChargeAmount: charge.officialAmountSnapshot,
    customerChargeAmount: charge.customerChargeAmount,
    adjustmentAmount: charge.adjustmentAmount,
    adjustmentReason: charge.adjustmentReason,
    adjustmentNote: charge.adjustmentNote,
    confirmedAt: charge.confirmedAt,
    reconciliationLineId: charge.reconciliationLineId,
    postCloseReceivableId: charge.postCloseReceivable?.id ?? null,
    reasonCode: null,
    canIncrease,
  };
}

export function createRoadLiabilityCustomerChargeService(fastify: FastifyInstance) {
  const prisma = fastify.prisma;

  async function loadCharge(tx: Tx | typeof prisma, roadLiabilityId: string) {
    return tx.roadLiabilityCustomerCharge.findUnique({
      where: { roadLiabilityId },
      include: { postCloseReceivable: { select: { id: true, status: true } } },
    });
  }

  async function computeCanIncrease(
    charge: {
      contractPaymentId: string | null;
      destinationType: "RECONCILIATION" | "POST_CLOSE_RECEIVABLE" | "DIRECT_COLLECTION";
      postCloseReceivable: { id: string; status?: string } | null;
    },
    liability: { collectionStatus: string; attributedContractId: string | null },
  ): Promise<boolean> {
    if (liability.collectionStatus === "SETTLED") return false;
    if (charge.contractPaymentId) return false;
    if (charge.destinationType === "DIRECT_COLLECTION") return false;
    if (!liability.attributedContractId) return false;
    const contract = await prisma.contract.findUnique({
      where: { id: liability.attributedContractId },
      select: {
        status: true,
        reconciliation: { select: { finalizedAt: true, settledAt: true } },
      },
    });
    if (!contract) return false;
    if (charge.destinationType === "RECONCILIATION") {
      if (contract.status !== "REVIEW") return false;
      if (contract.reconciliation?.finalizedAt || contract.reconciliation?.settledAt) return false;
    }
    if (charge.destinationType === "POST_CLOSE_RECEIVABLE") {
      if (charge.postCloseReceivable?.status && charge.postCloseReceivable.status !== "OPEN") {
        return false;
      }
      if (!charge.postCloseReceivable) return false;
    }
    return true;
  }

  async function getReview(roadLiabilityId: string): Promise<RoadLiabilityCustomerChargeReview> {
    const liability = await prisma.roadLiability.findUnique({
      where: { id: roadLiabilityId },
      include: { attributedContract: { select: { id: true, status: true, carIn: { select: { id: true } } } } },
    });
    if (!liability) throw roadLiabilityNotFoundError();

    const existing = await loadCharge(prisma, roadLiabilityId);
    if (existing) {
      return lockedFromCharge(existing, await computeCanIncrease(existing, liability));
    }

    const empty = {
      officialAmount: liability.amount ?? 0,
      currency: liability.currency ?? "AED",
      suggestedCustomerChargeAmount: liability.amount ?? 0,
      minimumCustomerChargeAmount: liability.amount ?? 0,
      customerChargeAmount: null,
      adjustmentAmount: null,
      adjustmentReason: null,
      adjustmentNote: null,
      confirmedAt: null,
      reconciliationLineId: null,
      postCloseReceivableId: null,
      canIncrease: false,
    };

    if (liability.confirmationStatus === "PENDING_CONFIRMATION") {
      return { state: "NOT_ELIGIBLE", destination: null, reasonCode: "GPS_PENDING", ...empty };
    }
    if (liability.attributionStatus === "UNMATCHED") {
      return { state: "NOT_ELIGIBLE", destination: null, reasonCode: "UNMATCHED", ...empty };
    }
    if (liability.attributionStatus === "AMBIGUOUS") {
      return { state: "NOT_ELIGIBLE", destination: null, reasonCode: "AMBIGUOUS", ...empty };
    }
    if (!liability.attributedContractId || !liability.attributedContract) {
      return { state: "NOT_ELIGIBLE", destination: null, reasonCode: "NO_CONTRACT", ...empty };
    }
    if (!isChargeableRoadLiability(liability) || liability.amount == null) {
      return { state: "NOT_ELIGIBLE", destination: null, reasonCode: "NOT_CHARGEABLE", ...empty };
    }

    const destination = destinationForStatus(liability.attributedContract.status);
    if (!destination) {
      return { state: "NOT_ELIGIBLE", destination: null, reasonCode: "CONTRACT_NOT_READY", ...empty };
    }
    if (destination === "RECONCILIATION" && !liability.attributedContract.carIn) {
      return { state: "NOT_ELIGIBLE", destination: null, reasonCode: "CONTRACT_NOT_READY", ...empty };
    }

    const proposal = buildRoadLiabilityChargeProposal({ amount: liability.amount });
    return {
      state: "AVAILABLE",
      destination,
      officialAmount: proposal.officialAmount,
      currency: liability.currency ?? "AED",
      suggestedCustomerChargeAmount: proposal.suggestedCustomerChargeAmount,
      minimumCustomerChargeAmount: proposal.minimumCustomerChargeAmount,
      customerChargeAmount: null,
      adjustmentAmount: null,
      adjustmentReason: null,
      adjustmentNote: null,
      confirmedAt: null,
      reconciliationLineId: null,
      postCloseReceivableId: null,
      reasonCode: null,
      canIncrease: false,
    };
  }

  async function persistCharge(
    tx: Tx,
    input: {
      liability: {
        id: string;
        type: "RTA_VIOLATION" | "SALIK_TOLL" | "SALIK_VIOLATION" | "SALIK_PARKING";
        amount: number;
        attributedContractId: string;
        authoritativeExternalReference: string | null;
      };
      contract: {
        id: string;
        status: ContractStatus;
        reconciliation: { id: string; finalizedAt?: Date | null; settledAt?: Date | null } | null;
        carIn: { id: string } | null;
      };
      destination: "RECONCILIATION" | "POST_CLOSE_RECEIVABLE";
      derived: Extract<ReturnType<typeof deriveCustomerChargeAdjustment>, { ok: true }>;
      adjustmentNote: string | null;
      actorUserId: number;
    },
  ) {
    return persistRoadLiabilityCustomerChargeInTx(tx, {
      liability: input.liability,
      contract: {
        id: input.contract.id,
        status: input.contract.status,
        reconciliation: input.contract.reconciliation
          ? {
              id: input.contract.reconciliation.id,
              finalizedAt: input.contract.reconciliation.finalizedAt ?? null,
            }
          : null,
        carIn: input.contract.carIn,
      },
      destination: input.destination,
      derived: input.derived,
      adjustmentNote: input.adjustmentNote,
      actorUserId: input.actorUserId,
    });
  }

  async function increaseUnlockedCharge(
    tx: Tx,
    input: {
      existing: {
        id: string;
        officialAmountSnapshot: number;
        customerChargeAmount: number;
        contractPaymentId: string | null;
        destinationType: "RECONCILIATION" | "POST_CLOSE_RECEIVABLE" | "DIRECT_COLLECTION";
        reconciliationLineId: string | null;
        postCloseReceivable: { id: string } | null;
      };
      derived: Extract<ReturnType<typeof deriveCustomerChargeAdjustment>, { ok: true }>;
      actorUserId: number;
      liabilityId: string;
      contract: {
        id: string;
        status: ContractStatus;
        reconciliation: { id: string; finalizedAt: Date | null; settledAt: Date | null } | null;
      };
    },
  ) {
    if (input.derived.customerChargeAmount <= input.existing.customerChargeAmount) return null;
    if (input.derived.officialAmount !== input.existing.officialAmountSnapshot) return null;
    if (input.existing.contractPaymentId) return null;
    const liability = await tx.roadLiability.findUnique({ where: { id: input.liabilityId } });
    if (!liability || liability.collectionStatus === "SETTLED") return null;
    if (input.existing.destinationType === "RECONCILIATION") {
      if (input.contract.status !== "REVIEW") return null;
      if (input.contract.reconciliation?.finalizedAt || input.contract.reconciliation?.settledAt) {
        return null;
      }
    }
    if (input.existing.destinationType === "POST_CLOSE_RECEIVABLE") {
      const receivable = await tx.contractPostCloseReceivable.findUnique({
        where: { customerChargeId: input.existing.id },
      });
      if (!receivable || receivable.status !== "OPEN") return null;
    }

    await tx.roadLiabilityCustomerCharge.update({
      where: { id: input.existing.id },
      data: {
        customerChargeAmount: input.derived.customerChargeAmount,
        adjustmentAmount: input.derived.adjustmentAmount,
        adjustmentReason: input.derived.adjustmentReason,
        confirmedByUserId: input.actorUserId,
        confirmedAt: new Date(),
      },
    });
    if (input.existing.reconciliationLineId) {
      await tx.contractReconciliationLine.update({
        where: { id: input.existing.reconciliationLineId },
        data: {
          amount: input.derived.customerChargeAmount,
          adjustmentAmount: input.derived.adjustmentAmount,
          adjustmentReason: input.derived.adjustmentReason,
          confirmedByUserId: input.actorUserId,
          confirmedAt: new Date(),
        },
      });
      if (input.contract.reconciliation) {
        const allLines = await tx.contractReconciliationLine.findMany({
          where: { reconciliationId: input.contract.reconciliation.id },
        });
        await tx.contractReconciliation.update({
          where: { id: input.contract.reconciliation.id },
          data: {
            ...reconciliationTotalsFromLines(allLines),
            depositAmount: 0,
            deductions: 0,
          },
        });
      }
    }
    if (input.existing.postCloseReceivable) {
      await tx.contractPostCloseReceivable.update({
        where: { id: input.existing.postCloseReceivable.id },
        data: { amount: input.derived.customerChargeAmount },
      });
    }
    await tx.auditLog.create({
      data: {
        actorUserId: input.actorUserId,
        action: "ROAD_LIABILITY_CHARGE_INCREASED",
        entityType: "road_liability_customer_charge",
        entityId: input.existing.id,
        metadata: {
          roadLiabilityId: input.liabilityId,
          officialAmount: input.derived.officialAmount,
          previousCustomerChargeAmount: input.existing.customerChargeAmount,
          customerChargeAmount: input.derived.customerChargeAmount,
          adjustmentAmount: input.derived.adjustmentAmount,
          adjustmentReason: input.derived.adjustmentReason,
        },
      },
    });
    const updated = await loadCharge(tx, input.liabilityId);
    return updated ? lockedFromCharge(updated) : null;
  }

  function samePayloadLocked(
    existing: { customerChargeAmount: number; adjustmentReason: string | null },
    derived: { customerChargeAmount: number; adjustmentReason: string | null },
  ): boolean {
    return (
      existing.customerChargeAmount === derived.customerChargeAmount &&
      (existing.adjustmentReason ?? null) === derived.adjustmentReason
    );
  }

  async function confirm(
    roadLiabilityId: string,
    input: ConfirmInput,
    actorUserId: number,
    options?: { expectedContractId?: string; expectedDestination?: "RECONCILIATION" | "POST_CLOSE_RECEIVABLE" },
  ) {
    const liability = await prisma.roadLiability.findUnique({ where: { id: roadLiabilityId } });
    if (!liability) throw roadLiabilityNotFoundError();
    if (!liability.attributedContractId) throw contractError.roadLiabilityNotChargeable();
    if (options?.expectedContractId && liability.attributedContractId !== options.expectedContractId) {
      throw contractError.roadLiabilityContractMismatch();
    }
    const contractId = liability.attributedContractId;

    return withTransaction(prisma, async (tx) => {
      await acquireAdvisoryLocks(tx, [
        { namespace: CONTRACT_RECONCILE_LOCK_NS, entityId: contractId },
        { namespace: ROAD_LIABILITY_CHARGE_LOCK_NS, entityId: roadLiabilityId },
      ]);

      const contract = await tx.contract.findUnique({
        where: { id: contractId },
        include: { carIn: true, carOut: true, reconciliation: true },
      });
      if (!contract) throw contractError.notFound();
      if (options?.expectedContractId && contract.id !== options.expectedContractId) {
        throw contractError.roadLiabilityContractMismatch();
      }

      const fresh = await tx.roadLiability.findUnique({ where: { id: roadLiabilityId } });
      if (!fresh) throw roadLiabilityNotFoundError();
      if (fresh.attributedContractId !== contractId) throw contractError.roadLiabilityContractMismatch();
      if (!isChargeableRoadLiability(fresh) || fresh.amount == null) {
        throw contractError.roadLiabilityNotChargeable();
      }

      const destination = destinationForStatus(contract.status);
      if (!destination) throw contractError.roadLiabilityNotChargeable();
      if (options?.expectedDestination && destination !== options.expectedDestination) {
        throw contractError.roadLiabilityNotChargeable();
      }
      if (destination === "RECONCILIATION" && !contract.carIn) throw contractError.carInRequired();
      if (destination === "RECONCILIATION") {
        assertReconciliationLinesEditable(contract.status, contract.reconciliation);
      }
      if (destination === "POST_CLOSE_RECEIVABLE") {
        if (!contract.carOut || !contract.carIn) throw contractError.roadLiabilityNotChargeable();
        const occurred = fresh.occurredAt.getTime();
        if (
          occurred < contract.carOut.occurredAt.getTime() ||
          occurred >= contract.carIn.occurredAt.getTime()
        ) {
          throw contractError.roadLiabilityNotChargeable();
        }
      }

      const derived = deriveCustomerChargeAdjustment({
        officialAmount: fresh.amount,
        customerChargeAmount: input.customerChargeAmount,
        adjustmentReason: input.adjustmentReason,
      });
      if (!derived.ok) throwChargeAdjustmentError(derived.reason);

      const existing = await loadCharge(tx, roadLiabilityId);
      if (existing) {
        if (samePayloadLocked(existing, derived)) return lockedFromCharge(existing);
        const increased = await increaseUnlockedCharge(tx, {
          existing,
          derived,
          actorUserId,
          liabilityId: roadLiabilityId,
          contract,
        });
        if (increased) return increased;
        throw contractError.roadLiabilityAlreadyCharged();
      }

      try {
        await persistCharge(tx, {
          liability: {
            id: fresh.id,
            type: fresh.type,
            amount: fresh.amount,
            attributedContractId: contractId,
            authoritativeExternalReference: fresh.authoritativeExternalReference,
          },
          contract,
          destination,
          derived,
          adjustmentNote: input.adjustmentNote?.trim() || null,
          actorUserId,
        });
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        const raced = await loadCharge(tx, roadLiabilityId);
        if (raced && samePayloadLocked(raced, derived)) return lockedFromCharge(raced);
        throw contractError.roadLiabilityAlreadyCharged();
      }

      const created = await loadCharge(tx, roadLiabilityId);
      if (!created) throw contractError.roadLiabilityAlreadyCharged();
      return lockedFromCharge(created);
    });
  }

  async function confirmWithIdempotency(
    roadLiabilityId: string,
    input: ConfirmInput,
    actorUserId: number,
    idempotencyKey?: string,
    options?: { expectedContractId?: string; expectedDestination?: "RECONCILIATION" | "POST_CLOSE_RECEIVABLE" },
  ) {
    const run = () => confirm(roadLiabilityId, input, actorUserId, options);
    if (!idempotencyKey) return run();
    const outcome = await runIdempotent(
      prisma,
      {
        scope: `road-liability:confirm-charge:${roadLiabilityId}`,
        key: idempotencyKey,
        fingerprint: fingerprintIdempotentPayload({
          customerChargeAmount: input.customerChargeAmount,
          adjustmentReason: input.adjustmentReason ?? null,
          adjustmentNote: input.adjustmentNote ?? null,
        }),
      },
      run,
    );
    if (outcome.deduped) return getReview(roadLiabilityId);
    return getReview(roadLiabilityId);
  }

  async function confirmForContract(
    contractId: string,
    roadLiabilityId: string,
    input: ConfirmInput,
    actorUserId: number,
    idempotencyKey?: string,
  ) {
    return confirmWithIdempotency(roadLiabilityId, input, actorUserId, idempotencyKey, {
      expectedContractId: contractId,
      expectedDestination: "RECONCILIATION",
    });
  }

  return { getReview, confirmWithIdempotency, confirmForContract };
}
