import type { PrismaClient, TarsPortalKind } from "@prisma/client";
import type { Tx } from "src/lib/db/transaction";
import { TarsPortalErrorCode } from "src/modules/integrations/tars-portal/tars-portal.errors";

export const PORTAL_EGRESS_MAX_AGE_MS = 2 * 60 * 60 * 1000;

export type PortalEgressConfig = {
  lastCheckedAt?: string | null;
  lastSuccessAt?: string | null;
  lastWorkerId?: string | null;
  lastCountryCode?: string | null;
  lastErrorCode?: string | null;
};

export function parsePortalEgressConfig(raw: unknown): PortalEgressConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const row = raw as Record<string, unknown>;
  return {
    lastCheckedAt: typeof row.lastCheckedAt === "string" ? row.lastCheckedAt : null,
    lastSuccessAt: typeof row.lastSuccessAt === "string" ? row.lastSuccessAt : null,
    lastWorkerId: typeof row.lastWorkerId === "string" ? row.lastWorkerId : null,
    lastCountryCode: typeof row.lastCountryCode === "string" ? row.lastCountryCode : null,
    lastErrorCode: typeof row.lastErrorCode === "string" ? row.lastErrorCode : null,
  };
}

export function isPortalEgressVerified(
  raw: unknown,
  nowMs = Date.now(),
  workerId?: string,
): boolean {
  const cfg = parsePortalEgressConfig(raw);
  if (!cfg.lastSuccessAt) return false;
  if (cfg.lastErrorCode) return false;
  if (workerId && cfg.lastWorkerId !== workerId) return false;
  const at = Date.parse(cfg.lastSuccessAt);
  if (!Number.isFinite(at)) return false;
  return nowMs - at <= PORTAL_EGRESS_MAX_AGE_MS;
}

export function portalEgressSessionFailure(raw: unknown, nowMs = Date.now()): string | null {
  if (isPortalEgressVerified(raw, nowMs)) return null;
  const cfg = parsePortalEgressConfig(raw);
  if (cfg.lastErrorCode === TarsPortalErrorCode.EGRESS_BLOCKED) {
    return TarsPortalErrorCode.EGRESS_BLOCKED;
  }
  if (!cfg.lastSuccessAt) return TarsPortalErrorCode.EGRESS_BLOCKED;
  return TarsPortalErrorCode.EGRESS_BLOCKED;
}

type Db = PrismaClient | Tx;

export async function recordPortalEgressResult(
  db: Db,
  input: {
    companyId: number;
    portal: TarsPortalKind;
    workerId: string;
    ok: boolean;
    countryCode?: string | null;
    errorCode?: string | null;
    checkedAt?: Date;
  },
): Promise<void> {
  const checkedAt = input.checkedAt ?? new Date();
  const account = await db.tarsPortalAccount.findUnique({
    where: { companyId_portal: { companyId: input.companyId, portal: input.portal } },
    select: { egressConfig: true },
  });
  const prior = parsePortalEgressConfig(account?.egressConfig);
  const next: PortalEgressConfig = {
    lastCheckedAt: checkedAt.toISOString(),
    lastWorkerId: input.workerId,
    lastCountryCode: input.countryCode ?? prior.lastCountryCode ?? null,
    lastErrorCode: input.ok ? null : input.errorCode ?? TarsPortalErrorCode.EGRESS_BLOCKED,
    // The latest probe result governs: a failure invalidates any prior
    // success immediately instead of riding out the 2h validity window.
    lastSuccessAt: input.ok ? checkedAt.toISOString() : null,
  };
  await db.tarsPortalAccount.update({
    where: { companyId_portal: { companyId: input.companyId, portal: input.portal } },
    data: { egressConfig: next },
  });
}