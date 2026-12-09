import type { PrismaClient } from "@prisma/client";
import { PortalTarsProvider } from "src/modules/integrations/tars/providers/tars-portal.provider";
import { TarsUnconfiguredProvider } from "src/modules/integrations/tars/providers/tars-unconfigured.provider";
import { isPortalActiveFor } from "src/modules/integrations/tars-portal/tars-portal.config";
import type { TarsProvider } from "src/modules/integrations/tars/tars.types";

export type TarsProviderMode = "unconfigured" | "portal" | "official_api";

let override: TarsProvider | undefined;
let lastRequestedCompanyCode: string | null = null;
let runtimePrisma: PrismaClient | undefined;

/**
 * Wired from the Prisma plugin so portal providers can enqueue jobs without
 * threading Prisma through every call site.
 */
export function setTarsProviderPrismaClient(prisma: PrismaClient): void {
  runtimePrisma = prisma;
}

/** Test/runtime access for portal async polling. */
export function getTarsProviderPrismaClient(): PrismaClient | undefined {
  return runtimePrisma;
}

export function resolveTarsProviderMode(companyCode: string): TarsProviderMode {
  if (isPortalActiveFor(companyCode)) return "portal";
  return "unconfigured";
}

/**
 * Test-only injection point (mirrors the payment/OCR provider factories).
 */
export function setTarsProviderForTests(provider: TarsProvider | undefined): void {
  override = provider;
  lastRequestedCompanyCode = null;
}

/** Test-only: the company code the last provider resolution routed for. */
export function lastTarsProviderCompanyCode(): string | null {
  return lastRequestedCompanyCode;
}

/**
 * Provider selection for one operating company. There is intentionally no branch
 * on TARS_ENABLED: an operator flag must never conjure a configured provider.
 * Portal mode is selected from the cached portal-active snapshot.
 *
 * The company code always comes from `Contract.companyId` (historical ownership),
 * never from the Vehicle's current company or from a request parameter.
 */
export function createTarsProvider(companyCode: string): TarsProvider {
  lastRequestedCompanyCode = companyCode;
  if (override) return override;
  if (resolveTarsProviderMode(companyCode) === "portal") {
    if (!runtimePrisma) {
      return new TarsUnconfiguredProvider(companyCode);
    }
    return new PortalTarsProvider(companyCode, runtimePrisma);
  }
  return new TarsUnconfiguredProvider(companyCode);
}