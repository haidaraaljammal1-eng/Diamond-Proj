import type { FastifyInstance } from "fastify";
import { hasPermission, type AuthUser } from "src/lib/context/auth-context";
import { PERMISSIONS } from "src/constants/permissions";
import { salikFinancialAttachEnabled, salikFinancialIngestEnabled } from "./feed-gate";
import type { Snapshot } from "./read-model";

export type SalikFinancialLinkStatus =
  | "linked_contract"
  | "customer_liability"
  | "awaiting_reconciliation"
  | "collected"
  | "needs_attention"
  | "free_crossing"
  | "outside_period"
  | "integration_disabled";

export type SalikFinancialLink = {
  feed: "trips" | "pending" | "parking";
  officialRef: string;
  status: SalikFinancialLinkStatus;
  contractId: string | null;
  contractNumber: string | null;
  liabilityId: string | null;
};

function collectRefs(snapshot: Snapshot): Array<{ feed: "trips" | "pending" | "parking"; officialRef: string }> {
  const refs: Array<{ feed: "trips" | "pending" | "parking"; officialRef: string }> = [];
  for (const feed of ["trips", "pending", "parking"] as const) {
    for (const row of snapshot.feeds[feed]?.rows ?? []) {
      refs.push({ feed, officialRef: row.ref });
    }
  }
  return refs;
}

export async function attachSalikFinancialLinks(
  app: FastifyInstance,
  viewer: AuthUser,
  companyId: number,
  snapshot: Snapshot,
): Promise<{
  ingestEnabled: boolean;
  attachEnabled: boolean;
  links: SalikFinancialLink[];
}> {
  const ingestEnabled = salikFinancialIngestEnabled();
  const attachEnabled = salikFinancialAttachEnabled();
  if (!hasPermission(viewer, PERMISSIONS.VIOLATIONS_READ)) {
    return { ingestEnabled, attachEnabled, links: [] };
  }

  const refs = collectRefs(snapshot);
  if (refs.length === 0) return { ingestEnabled, attachEnabled, links: [] };

  const officialRefs = [...new Set(refs.map((row) => row.officialRef))];
  const events = await app.prisma.salikCanonicalEvent.findMany({
    where: { companyId, officialRef: { in: officialRefs } },
    select: {
      officialRef: true,
      lastFeed: true,
      eligibility: true,
      attachStatus: true,
      amountFils: true,
      liabilityId: true,
      attributedContractId: true,
    },
    take: 1500,
  });
  const liabilityIds = events.map((row) => row.liabilityId).filter((id): id is string => Boolean(id));
  const contractIds = [
    ...new Set(events.map((row) => row.attributedContractId).filter((id): id is string => Boolean(id))),
  ];
  const [liabilities, contracts] = await Promise.all([
    liabilityIds.length
      ? app.prisma.roadLiability.findMany({
          where: { id: { in: liabilityIds } },
          select: {
            id: true,
            collectionStatus: true,
            attributedContractId: true,
            attributedContract: { select: { id: true, contractNumber: true, status: true } },
          },
        })
      : Promise.resolve([]),
    contractIds.length
      ? app.prisma.contract.findMany({
          where: { id: { in: contractIds } },
          select: { id: true, contractNumber: true, status: true },
        })
      : Promise.resolve([]),
  ]);
  const liabilityById = new Map(liabilities.map((row) => [row.id, row]));
  const contractById = new Map(contracts.map((row) => [row.id, row]));
  const eventByRef = new Map(events.map((row) => [row.officialRef, row]));

  const links: SalikFinancialLink[] = refs.map(({ feed, officialRef }) => {
    const event = eventByRef.get(officialRef);
    if (!ingestEnabled || !attachEnabled) {
      return {
        feed,
        officialRef,
        status: "integration_disabled",
        contractId: null,
        contractNumber: null,
        liabilityId: null,
      };
    }
    if (!event) {
      return {
        feed,
        officialRef,
        status: "needs_attention",
        contractId: null,
        contractNumber: null,
        liabilityId: null,
      };
    }
    if (event.eligibility === "INFORMATIONAL_ZERO" || event.amountFils === 0) {
      return {
        feed,
        officialRef,
        status: "free_crossing",
        contractId: event.attributedContractId,
        contractNumber: event.attributedContractId
          ? (contractById.get(event.attributedContractId)?.contractNumber ?? null)
          : null,
        liabilityId: null,
      };
    }
    if (
      event.eligibility === "BEFORE_EFFECTIVE" ||
      event.eligibility === "NO_EFFECTIVE_TIMESTAMP"
    ) {
      return {
        feed,
        officialRef,
        status: "outside_period",
        contractId: null,
        contractNumber: null,
        liabilityId: null,
      };
    }
    if (event.eligibility === "REVIEW" || event.attachStatus === "BLOCKED") {
      return {
        feed,
        officialRef,
        status: "needs_attention",
        contractId: event.attributedContractId,
        contractNumber: event.attributedContractId
          ? (contractById.get(event.attributedContractId)?.contractNumber ?? null)
          : null,
        liabilityId: event.liabilityId,
      };
    }
    const liability = event.liabilityId ? liabilityById.get(event.liabilityId) : null;
    const contract =
      liability?.attributedContract ??
      (event.attributedContractId ? contractById.get(event.attributedContractId) : null);
    if (liability?.collectionStatus === "SETTLED") {
      return {
        feed,
        officialRef,
        status: "collected",
        contractId: contract?.id ?? null,
        contractNumber: contract?.contractNumber ?? null,
        liabilityId: liability.id,
      };
    }
    if (contract?.status === "REVIEW") {
      return {
        feed,
        officialRef,
        status: "awaiting_reconciliation",
        contractId: contract.id,
        contractNumber: contract.contractNumber,
        liabilityId: liability?.id ?? event.liabilityId,
      };
    }
    if (liability) {
      return {
        feed,
        officialRef,
        status: "customer_liability",
        contractId: contract?.id ?? null,
        contractNumber: contract?.contractNumber ?? null,
        liabilityId: liability.id,
      };
    }
    return {
      feed,
      officialRef,
      status: contract ? "linked_contract" : "needs_attention",
      contractId: contract?.id ?? null,
      contractNumber: contract?.contractNumber ?? null,
      liabilityId: null,
    };
  });

  return { ingestEnabled, attachEnabled, links };
}
