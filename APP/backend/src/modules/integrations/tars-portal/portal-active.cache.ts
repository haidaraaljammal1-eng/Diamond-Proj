import type { PrismaClient } from "@prisma/client";
import { getTarsPortalConfig } from "src/modules/integrations/tars-portal/tars-portal.config";

const CACHE_TTL_MS = 30_000;
let loadedAt = 0;
const activeTarsByCompanyCode = new Map<string, boolean>();

export function portalGloballyEnabled(): boolean {
  const runtime = process.env.TARS_PORTAL_ENABLED;
  if (runtime === "true") return true;
  if (runtime === "false") return false;
  return getTarsPortalConfig().enabled;
}

export async function refreshPortalActiveCache(prisma: PrismaClient): Promise<void> {
  activeTarsByCompanyCode.clear();
  if (!portalGloballyEnabled()) {
    loadedAt = Date.now();
    return;
  }
  const rows = await prisma.tarsPortalAccount.findMany({
    where: { enabled: true, portal: "TARS" },
    select: { company: { select: { code: true } } },
  });
  for (const row of rows) {
    activeTarsByCompanyCode.set(row.company.code.toUpperCase(), true);
  }
  loadedAt = Date.now();
}

/** Sync snapshot for provider selection — stale cache is fail-closed (inactive). */
export function isPortalActiveFor(companyCode: string): boolean {
  if (!portalGloballyEnabled()) return false;
  if (Date.now() - loadedAt > CACHE_TTL_MS) return false;
  return activeTarsByCompanyCode.get(companyCode.trim().toUpperCase()) ?? false;
}

/** Test-only reset */
export function resetPortalActiveCacheForTests(): void {
  loadedAt = 0;
  activeTarsByCompanyCode.clear();
}