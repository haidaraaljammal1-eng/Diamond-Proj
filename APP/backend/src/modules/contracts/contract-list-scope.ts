import type { Prisma } from "@prisma/client";

/**
 * Company predicate shared by `GET /contracts` and the WhatsApp customer-context
 * rental summary. Diamond has no per-user company ACL: company-scoped RBAC is
 * deferred, and the contracts list returns every company unless the caller
 * passes `companyId`. Omitting it here keeps WhatsApp from inventing a narrower
 * or wider company set than that list.
 */
export function contractListCompanyWhere(companyId?: number): Prisma.ContractWhereInput {
  return companyId != null ? { companyId } : {};
}
