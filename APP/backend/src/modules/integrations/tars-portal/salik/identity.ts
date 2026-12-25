import type { SalikCanonicalKind, SalikFinancialFeed } from "@prisma/client";

export function canonicalKindForFeed(feed: SalikFinancialFeed): SalikCanonicalKind {
  return feed === "PARKING" ? "PARKING" : "TOLL";
}

/**
 * Account- and type-scoped official identity. References are not global.
 * Pending tolls currently expose رقم العملية; posted Excel trips expose رقم الرحلة.
 * Those namespaces are not assumed equal.
 */
export function salikIdentityKey(input: {
  companyId: number;
  accountId: string;
  kind: SalikCanonicalKind;
  officialRef: string;
}): string {
  return `${input.companyId}|${input.accountId}|${input.kind}|${input.officialRef.trim()}`;
}

export function salikObservationEventId(input: {
  accountId: string;
  kind: SalikCanonicalKind;
  officialRef: string;
}): string {
  return `${input.accountId}:${input.kind}:${input.officialRef.trim()}`;
}
