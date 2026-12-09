import type { PrismaClient } from "@prisma/client";
import { getTarsPortalConfig } from "src/modules/integrations/tars-portal/tars-portal.config";

const CACHE_TTL_MS = 30_000;
let loadedAt = 0;
const activeTarsByCompanyCode = new Map<string, boolean>();

export async function refreshPortalActiveCache(prisma: PrismaClient): Promise<void> {
  const config = getTarsPortalConfig();
  activeTarsByCompanyCode.clear();
  if (!config.enabled) {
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
  if (!getTarsPortalConfig().enabled) return false;
  if (Date.now() - loadedAt > CACHE_TTL_MS) return false;
  return activeTarsByCompanyCode.get(companyCode.trim().toUpperCase()) ?? false;
}

/** Test-only reset */
export function resetPortalActiveCacheForTests(): void {
  loadedAt = 0;
  activeTarsByCompanyCode.clear();
}