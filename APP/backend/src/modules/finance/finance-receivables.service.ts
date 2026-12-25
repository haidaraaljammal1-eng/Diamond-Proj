import type { Prisma, PrismaClient } from "@prisma/client";
import type { OpenReceivableSourceType } from "src/modules/finance/finance.constants";
import { FINANCE_CURRENCY } from "src/modules/finance/finance.constants";
import {
  type OpenReceivableRow,
  toCustomerSummary,
  toFinanceCompanyRef,
  toVehicleSummary,
} from "src/modules/finance/finance.mapper";
import { COMPANY_REF_SELECT } from "src/modules/operating-companies/company-ref";
import {
  contractCompanyScopeWhere,
  type FinanceCompanyScope,
} from "src/modules/finance/finance-company-scope";
import {
  AWAITING_PAYMENT_RENEWAL_FILTER,
  OUTSTANDING_OFFICE_RENEWAL_FILTER,
} from "src/modules/contracts/contracts-renewal-collection";
import { COLLECTIBLE_WHERE } from "src/modules/road-liabilities/road-liability.mapper";
import { wholeAedToFils } from "src/modules/money/fils";
import { STAFF_MANUAL_SOURCE_KEY } from "src/modules/road-liabilities/road-liability.constants";
import { resolveCollectionAuthorization } from "src/modules/road-liabilities/road-liability-collection.capability";

const ALL_COMPANIES: FinanceCompanyScope = { kind: "ALL" };

/** Matches Finance Collected: trusted Stripe CARD or explicit CASH collections. */
const TRUSTED_CUSTOMER_COLLECTION: Prisma.ContractPaymentWhereInput = {
  status: "CONFIRMED",
  confirmedAt: { not: null },
  OR: [
    { method: "CARD", provider: "stripe" },
    { method: "CASH", provider: null },
  ],
};

const CONTRACT_INCLUDE = {
  customer: { select: { id: true, name: true } },
  vehicle: { select: { id: true, vehicleName: true, plateNumber: true } },
  acceptance: { select: { acceptedAt: true } },
  // A receivable carries no company column: it derives from the Contract, which
  // already froze its company. Selected in the same query, so never an N+1.
  company: { select: COMPANY_REF_SELECT },
} as const;

function latestPaymentState(
  payments: { id: string; status: string }[],
): { paymentState: string; latestPaymentId: string | null } {
  const latest = payments[0];
  return {
    paymentState: latest?.status ?? "UNPAID",
    latestPaymentId: latest?.id ?? null,
  };
}

function matchesSearch(row: OpenReceivableRow, search?: string): boolean {
  if (!search?.trim()) return true;
  const q = search.trim().toLowerCase();
  return (
    row.contractNumber.toLowerCase().includes(q) ||
    row.customer?.name.toLowerCase().includes(q) ||
    row.vehicle?.vehicleName?.toLowerCase().includes(q) ||
    row.vehicle?.plateNumber?.toLowerCase().includes(q) ||
    row.sourceId.toLowerCase().includes(q)
  );
}

export function createFinanceReceivablesService(prisma: PrismaClient) {
  async function fetchRentalOutstanding(
    contractWhere: Prisma.ContractWhereInput | undefined,
  ): Promise<OpenReceivableRow[]> {
    const contracts = await prisma.contract.findMany({
      where: {
        ...contractWhere,
        status: "SIGNED",
        NOT: {
          payments: {
            some: {
              purpose: "RENTAL",
              ...TRUSTED_CUSTOMER_COLLECTION,
            },
          },
        },
      },
      include: {
        ...CONTRACT_INCLUDE,
        payments: {
          where: { purpose: "RENTAL" },
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { id: true, status: true },
        },
      },
    });

    return contracts.map((contract) => {
      const paymentMeta = latestPaymentState(contract.payments);
      const amountDue = wholeAedToFils(contract.agreedAmount);
      return {
        sourceType: "RENTAL" as const,
        sourceId: contract.id,
        contractId: contract.id,
        contractNumber: contract.contractNumber,
        customer: toCustomerSummary(contract.customer),
        vehicle: toVehicleSummary(contract.vehicle),
        company: toFinanceCompanyRef(contract.company),
        amountDue,
        amountPaid: 0,
        outstandingAmount: amountDue,
        currency: contract.currency,
        obligationCreatedAt: contract.acceptance?.acceptedAt ?? contract.updatedAt,
        paymentState: paymentMeta.paymentState,
        paymentPurpose: "RENTAL",
        latestPaymentId: paymentMeta.latestPaymentId,
      };
    });
  }

  async function fetchRenewalOutstanding(
    contractWhere: Prisma.ContractWhereInput | undefined,
  ): Promise<OpenReceivableRow[]> {
    const renewals = await prisma.contractRenewal.findMany({
      where: {
        OR: [
          {
            ...OUTSTANDING_OFFICE_RENEWAL_FILTER,
            contract: {
              ...(contractWhere ?? {}),
              status: { not: "REVIEW" },
            },
          },
          {
            ...AWAITING_PAYMENT_RENEWAL_FILTER,
            contract: {
              ...(contractWhere ?? {}),
              status: { not: "REVIEW" },
            },
          },
        ],
      },
      include: {
        contract: {
          include: {
            ...CONTRACT_INCLUDE,
          },
        },
        settledPayment: { select: { id: true, status: true } },
      },
    });

    return renewals.map((renewal) => {
      const contract = renewal.contract;
      const latestPayments = renewal.settledPayment
        ? [{ id: renewal.settledPayment.id, status: renewal.settledPayment.status }]
        : [];
      const paymentMeta = latestPaymentState(latestPayments);
      const amountDue = wholeAedToFils(renewal.additionalAmount);
      return {
        sourceType: "RENEWAL" as const,
        sourceId: renewal.id,
        contractId: contract.id,
        contractNumber: contract.contractNumber,
        customer: toCustomerSummary(contract.customer),
        vehicle: toVehicleSummary(contract.vehicle),
        company: toFinanceCompanyRef(contract.company),
        amountDue,
        amountPaid: 0,
        outstandingAmount: amountDue,
        currency: contract.currency,
        obligationCreatedAt: renewal.appliedAt ?? renewal.approvedAt!,
        paymentState: paymentMeta.paymentState,
        paymentPurpose: "RENEWAL",
        latestPaymentId: paymentMeta.latestPaymentId,
      };
    });
  }

  async function fetchReconciliationOutstanding(
    contractWhere: Prisma.ContractWhereInput | undefined,
  ): Promise<OpenReceivableRow[]> {
    const approvedWhere: Prisma.ContractReconciliationWhereInput = {
      settledAt: null,
      approvedAt: { not: null },
      ...(contractWhere ? { contract: contractWhere } : {}),
    };
    const reviewCombinedWhere: Prisma.ContractReconciliationWhereInput = {
      settledAt: null,
      contract: {
        ...(contractWhere ?? {}),
        status: "REVIEW",
      },
    };
    const reconciliations = await prisma.contractReconciliation.findMany({
      where: { OR: [approvedWhere, reviewCombinedWhere] },
      include: {
        contract: {
          include: {
            ...CONTRACT_INCLUDE,
            renewals: {
              where: OUTSTANDING_OFFICE_RENEWAL_FILTER,
              select: { additionalAmount: true },
            },
          },
        },
        settledPayment: { select: { id: true, status: true } },
      },
    });

    return reconciliations.flatMap((reconciliation) => {
      const contract = reconciliation.contract;
      const renewalTotal = contract.renewals.reduce(
        (sum, row) => sum + wholeAedToFils(row.additionalAmount),
        0,
      );
      const amountDue = reconciliation.finalAmount + renewalTotal;
      if (amountDue <= 0) return [];
      const latestPayments = reconciliation.settledPayment
        ? [{ id: reconciliation.settledPayment.id, status: reconciliation.settledPayment.status }]
        : [];
      const paymentMeta = latestPaymentState(latestPayments);
      const amountDueValue = amountDue;
      return [{
        sourceType: "RECONCILIATION" as const,
        sourceId: reconciliation.id,
        contractId: contract.id,
        contractNumber: contract.contractNumber,
        customer: toCustomerSummary(contract.customer),
        vehicle: toVehicleSummary(contract.vehicle),
        company: toFinanceCompanyRef(contract.company),
        amountDue: amountDueValue,
        amountPaid: 0,
        outstandingAmount: amountDueValue,
        currency: contract.currency,
        obligationCreatedAt: reconciliation.approvedAt ?? reconciliation.updatedAt,
        paymentState: paymentMeta.paymentState,
        paymentPurpose: "RECONCILIATION",
        latestPaymentId: paymentMeta.latestPaymentId,
      }];
    });
  }

  async function fetchRoadLiabilityOutstanding(
    contractWhere: Prisma.ContractWhereInput | undefined,
  ): Promise<OpenReceivableRow[]> {
    const liabilities = await prisma.roadLiability.findMany({
      where: {
        ...COLLECTIBLE_WHERE,
        authoritativeSourceKey: STAFF_MANUAL_SOURCE_KEY,
        ...(contractWhere ? { attributedContract: contractWhere } : {}),
        OR: [
          { customerCharge: { is: null } },
          {
            customerCharge: {
              is: {
                destinationType: "DIRECT_COLLECTION",
                operationalState: { not: "PAID" },
              },
            },
          },
        ],
        NOT: {
          customerCharge: {
            is: {
              destinationType: { in: ["RECONCILIATION", "POST_CLOSE_RECEIVABLE"] },
            },
          },
        },
      },
      include: {
        attributedContract: {
          include: CONTRACT_INCLUDE,
        },
        customerCharge: {
          include: {
            contractPayment: { select: { id: true, status: true } },
          },
        },
      },
    });

    const rows: OpenReceivableRow[] = [];
    for (const liability of liabilities) {
      const contract = liability.attributedContract;
      if (!contract || liability.amount == null) continue;

      const { capability } = await resolveCollectionAuthorization(
        prisma,
        contract.id,
        contract.customer?.id ?? null,
      );
      const cashConfirmEligible =
        capability.cashCollectionRequired &&
        liability.customerCharge?.destinationType === "DIRECT_COLLECTION" &&
        liability.customerCharge.operationalState !== "PAID";

      const payments = liability.customerCharge?.contractPayment
        ? [{ id: liability.customerCharge.contractPayment.id, status: liability.customerCharge.contractPayment.status }]
        : [];
      const paymentMeta = latestPaymentState(payments);
      const amountDue = liability.amount;

      rows.push({
        sourceType: "ROAD_LIABILITY",
        sourceId: liability.id,
        contractId: contract.id,
        contractNumber: contract.contractNumber,
        customer: toCustomerSummary(contract.customer),
        vehicle: toVehicleSummary(contract.vehicle),
        company: toFinanceCompanyRef(contract.company),
        amountDue,
        amountPaid: 0,
        outstandingAmount: amountDue,
        currency: liability.currency ?? "AED",
        obligationCreatedAt: liability.staffEnteredAt ?? liability.createdAt,
        paymentState: paymentMeta.paymentState,
        paymentPurpose: "ROAD_LIABILITY",
        latestPaymentId: paymentMeta.latestPaymentId,
        cashCollectionAvailable: cashConfirmEligible,
      });
    }
    return rows;
  }

  async function fetchPostCloseOutstanding(
    contractWhere: Prisma.ContractWhereInput | undefined,
  ): Promise<OpenReceivableRow[]> {
    const receivables = await prisma.contractPostCloseReceivable.findMany({
      where: {
        ...(contractWhere ? { contract: contractWhere } : {}),
        status: "OPEN",
        amount: { gt: 0 },
      },
      include: {
        contract: {
          include: CONTRACT_INCLUDE,
        },
        settledPayment: { select: { id: true, status: true } },
      },
    });

    return receivables.map((receivable) => {
      const contract = receivable.contract;
      const latestPayments = receivable.settledPayment
        ? [{ id: receivable.settledPayment.id, status: receivable.settledPayment.status }]
        : [];
      const paymentMeta = latestPaymentState(latestPayments);
      const amountDue = receivable.amount;
      return {
        sourceType: "POST_CLOSE_RECEIVABLE" as const,
        sourceId: receivable.id,
        contractId: contract.id,
        contractNumber: contract.contractNumber,
        customer: toCustomerSummary(contract.customer),
        vehicle: toVehicleSummary(contract.vehicle),
        company: toFinanceCompanyRef(contract.company),
        amountDue,
        amountPaid: 0,
        outstandingAmount: amountDue,
        currency: receivable.currency,
        obligationCreatedAt: receivable.createdAt,
        paymentState: paymentMeta.paymentState,
        paymentPurpose: "POST_CLOSE_RECEIVABLE",
        latestPaymentId: paymentMeta.latestPaymentId,
      };
    });
  }

  async function listAll(
    sourceType?: OpenReceivableSourceType,
    scope: FinanceCompanyScope = ALL_COMPANIES,
  ): Promise<OpenReceivableRow[]> {
    // Every open receivable hangs off a Contract, and a Contract always carries a
    // company. GENERAL therefore has no contract receivables — and Diamond has no
    // non-contract general receivable concept to invent one from.
    if (scope.kind === "GENERAL") return [];

    const contractWhere = contractCompanyScopeWhere(scope);
    const rows: OpenReceivableRow[] = [];
    if (!sourceType || sourceType === "RENTAL") {
      rows.push(...(await fetchRentalOutstanding(contractWhere)));
    }
    if (!sourceType || sourceType === "RENEWAL") {
      rows.push(...(await fetchRenewalOutstanding(contractWhere)));
    }
    if (!sourceType || sourceType === "RECONCILIATION") {
      rows.push(...(await fetchReconciliationOutstanding(contractWhere)));
    }
    if (!sourceType || sourceType === "POST_CLOSE_RECEIVABLE") {
      rows.push(...(await fetchPostCloseOutstanding(contractWhere)));
    }
    if (!sourceType || sourceType === "ROAD_LIABILITY") {
      rows.push(...(await fetchRoadLiabilityOutstanding(contractWhere)));
    }
    return rows;
  }

  return {
    /** Unpaginated open-receivable rows (same sources as the Finance grid). */
    async listAllOpenReceivableRows(
      scope: FinanceCompanyScope = ALL_COMPANIES,
    ): Promise<OpenReceivableRow[]> {
      return listAll(undefined, scope);
    },

    async totalOutstanding(scope: FinanceCompanyScope = ALL_COMPANIES): Promise<number> {
      const rows = await listAll(undefined, scope);
      return rows.reduce((sum, row) => sum + row.outstandingAmount, 0);
    },

    async breakdownBySource(scope: FinanceCompanyScope = ALL_COMPANIES): Promise<
      { sourceType: OpenReceivableSourceType; count: number; amount: number }[]
    > {
      const rows = await listAll(undefined, scope);
      const map = new Map<OpenReceivableSourceType, { count: number; amount: number }>();
      for (const type of ["RENTAL", "RENEWAL", "RECONCILIATION", "POST_CLOSE_RECEIVABLE", "ROAD_LIABILITY"] as const) {
        map.set(type, { count: 0, amount: 0 });
      }
      for (const row of rows) {
        const entry = map.get(row.sourceType)!;
        entry.count += 1;
        entry.amount += row.outstandingAmount;
      }
      return [...map.entries()].map(([sourceType, value]) => ({
        sourceType,
        ...value,
      }));
    },

    async listOpenReceivables(query: {
      page: number;
      pageSize: number;
      search?: string;
      sourceType?: OpenReceivableSourceType;
      sort?: string;
      scope?: FinanceCompanyScope;
    }) {
      let rows = await listAll(query.sourceType, query.scope ?? ALL_COMPANIES);
      rows = rows.filter((row) => matchesSearch(row, query.search));

      const sort = query.sort ?? "obligationCreatedAt:asc";
      const [field, direction] = sort.split(":");
      const dir = direction === "desc" ? -1 : 1;
      rows.sort((a, b) => {
        if (field === "amount") return (a.outstandingAmount - b.outstandingAmount) * dir;
        if (field === "sourceType") return a.sourceType.localeCompare(b.sourceType) * dir;
        return (a.obligationCreatedAt.getTime() - b.obligationCreatedAt.getTime()) * dir;
      });

      const total = rows.length;
      const skip = (query.page - 1) * query.pageSize;
      const data = rows.slice(skip, skip + query.pageSize);
      return { data, total, currency: FINANCE_CURRENCY };
    },
  };
}
