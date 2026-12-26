import type { PrismaClient } from "@prisma/client";
import type { Tx } from "src/lib/db/transaction";

const CONTRACT_FINANCE_LIMIT = 50;

export type ContractRoadLiabilityFinance = {
  outstandingTollAmount: number;
  outstandingParkingAmount: number;
  outstandingViolationAmount: number;
  outstandingTotal: number;
  items: Array<{
    id: string;
    type: "RTA_VIOLATION" | "SALIK_TOLL" | "SALIK_VIOLATION" | "SALIK_PARKING";
    occurredAt: Date;
    officialAmount: number | null;
    customerChargeAmount: number | null;
    collectionStatus: string;
    destination: "RECONCILIATION" | "POST_CLOSE_RECEIVABLE" | "DIRECT_COLLECTION" | null;
    postClose: boolean;
    settled: boolean;
  }>;
};

function customerAmount(row: {
  amount: number | null;
  customerCharge: { customerChargeAmount: number } | null;
}): number {
  return row.customerCharge?.customerChargeAmount ?? row.amount ?? 0;
}

export async function loadContractRoadLiabilityFinance(
  db: PrismaClient | Tx,
  contractId: string,
): Promise<ContractRoadLiabilityFinance> {
  const where = {
    attributedContractId: contractId,
    confirmationStatus: "CONFIRMED" as const,
    collectionStatus: { not: "VOID" as const },
    OR: [{ amount: null }, { amount: { gt: 0 } }],
  };
  const select = {
    id: true,
    type: true,
    occurredAt: true,
    amount: true,
    collectionStatus: true,
    customerCharge: {
      select: { customerChargeAmount: true, destinationType: true },
    },
  } as const;
  const [rows, openRows] = await Promise.all([
    db.roadLiability.findMany({
      where,
      select,
      orderBy: { occurredAt: "desc" },
      take: CONTRACT_FINANCE_LIMIT,
    }),
    db.roadLiability.findMany({
      where: { ...where, collectionStatus: "OPEN" },
      select,
    }),
  ]);

  let outstandingTollAmount = 0;
  let outstandingParkingAmount = 0;
  let outstandingViolationAmount = 0;
  for (const row of openRows) {
    const amount = customerAmount(row);
    if (row.type === "SALIK_TOLL") outstandingTollAmount += amount;
    else if (row.type === "SALIK_PARKING") outstandingParkingAmount += amount;
    else outstandingViolationAmount += amount;
  }

  return {
    outstandingTollAmount,
    outstandingParkingAmount,
    outstandingViolationAmount,
    outstandingTotal: outstandingTollAmount + outstandingParkingAmount + outstandingViolationAmount,
    items: rows.map((row) => ({
      id: row.id,
      type: row.type,
      occurredAt: row.occurredAt,
      officialAmount: row.amount,
      customerChargeAmount: row.customerCharge?.customerChargeAmount ?? row.amount,
      collectionStatus: row.collectionStatus,
      destination: row.customerCharge?.destinationType ?? null,
      postClose: row.customerCharge?.destinationType === "POST_CLOSE_RECEIVABLE",
      settled: row.collectionStatus === "SETTLED",
    })),
  };
}
