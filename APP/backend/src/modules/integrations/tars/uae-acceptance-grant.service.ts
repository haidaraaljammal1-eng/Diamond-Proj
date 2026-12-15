import type { Prisma, PrismaClient, TarsPortalJobKind } from "@prisma/client";
import { randomUUID } from "node:crypto";
import type { LiveGrant } from "src/modules/integrations/tars/uae-policy";
import {
  assertAcceptanceGrantOrigin,
  resolveAcceptancePortalBaseUrl,
} from "src/modules/integrations/tars/uae-portal-destination";
import { createPortalJobQueue } from "src/modules/integrations/tars-portal/portal-job.queue";

export const UAE_ACCEPTANCE_DEDUPE_PREFIX = "uae-accept:";

const READ_ONLY_OPERATIONS = ["LOGIN", "EGRESS_CHECK", "LOOKUP_AGREEMENT"] as const;

export function acceptanceDedupeKey(grantId: string, kind: string, token: string): string {
  return `${UAE_ACCEPTANCE_DEDUPE_PREFIX}${grantId}:${kind}:${token}`;
}

export function grantRowToLiveGrant(row: {
  companyId: number;
  deviceId: string;
  origin: string;
  profileHash: string;
  operations: string[];
  expiresAt: Date;
  purpose: string;
}): LiveGrant {
  return {
    company: row.companyId,
    device: row.deviceId,
    profileHash: row.profileHash,
    origin: row.origin,
    expires: row.expiresAt.getTime(),
    operations: row.operations,
    allowDeclaration: false,
    purpose: row.purpose === "READ_ONLY_ACCEPTANCE" ? "READ_ONLY_ACCEPTANCE" : undefined,
  };
}

export function isAcceptanceGrantRowActive(
  row: { revokedAt: Date | null; expiresAt: Date; purpose: string },
  now = Date.now(),
): boolean {
  return (
    row.purpose === "READ_ONLY_ACCEPTANCE" &&
    row.revokedAt === null &&
    row.expiresAt.getTime() > now &&
    row.expiresAt.getTime() > 0
  );
}

export function createUaeAcceptanceGrantService(prisma: PrismaClient) {
  const queue = createPortalJobQueue(prisma);

  async function issueReadOnlyGrant(input: {
    companyId: number;
    deviceId: string;
    origin: string;
    profileHash: string;
    operations: readonly string[];
    expiresAt: Date;
  }) {
    assertAcceptanceGrantOrigin(input.origin);
    for (const op of input.operations) {
      if (!(READ_ONLY_OPERATIONS as readonly string[]).includes(op)) {
        throw new Error("OPERATION_NOT_READ_ONLY");
      }
    }
    return prisma.tarsUaeAcceptanceGrant.create({
      data: {
        companyId: input.companyId,
        deviceId: input.deviceId,
        origin: input.origin,
        profileHash: input.profileHash,
        purpose: "READ_ONLY_ACCEPTANCE",
        operations: [...input.operations],
        expiresAt: input.expiresAt,
      },
    });
  }

  async function revokeGrant(grantId: string) {
    return prisma.tarsUaeAcceptanceGrant.updateMany({
      where: { id: grantId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async function findActiveGrant(companyId: number, deviceId: string) {
    const row = await prisma.tarsUaeAcceptanceGrant.findFirst({
      where: {
        companyId,
        deviceId,
        purpose: "READ_ONLY_ACCEPTANCE",
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: "desc" },
    });
    return row && isAcceptanceGrantRowActive(row) ? row : null;
  }

  async function resolveBoundGrant(grantId: string, companyId: number, deviceId: string) {
    const row = await prisma.tarsUaeAcceptanceGrant.findUnique({ where: { id: grantId } });
    if (!row || !isAcceptanceGrantRowActive(row)) return null;
    if (row.companyId !== companyId || row.deviceId !== deviceId) return null;
    return row;
  }

  async function enqueueAuthorizedReadJob(input: {
    grantId: string;
    companyId: number;
    deviceId: string;
    kind: TarsPortalJobKind;
    agreement?: string;
    portalBaseUrl?: string;
    harnessMatches?: Array<{
      company: number;
      agreement: string;
      did: string;
      receipt: string;
      active: boolean;
    }>;
  }) {
    const grant = await resolveBoundGrant(input.grantId, input.companyId, input.deviceId);
    if (!grant || !grant.operations.includes(input.kind)) throw new Error("GRANT_NOT_AUTHORIZED");
    const company = await prisma.operatingCompany.findUniqueOrThrow({
      where: { id: grant.companyId },
      select: { code: true },
    });
    const boundPortal = resolveAcceptancePortalBaseUrl(
      company.code,
      grant.origin,
      input.portalBaseUrl,
    );
    if (!boundPortal) throw new Error("PORTAL_DESTINATION_MISMATCH");
    const live = grantRowToLiveGrant(grant);
    const payload = {
      acceptanceGrantId: grant.id,
      grant: live,
      ...(input.portalBaseUrl ? { portalBaseUrl: input.portalBaseUrl } : {}),
      ...(input.kind === "LOOKUP_AGREEMENT"
        ? {
            agreement: (() => {
              if (!input.agreement?.trim()) throw new Error("AGREEMENT_REQUIRED");
              return input.agreement.trim();
            })(),
            ...(process.env.NODE_ENV === "test" &&
            process.env.TARS_ACCEPTANCE_HARNESS === "true" &&
            input.harnessMatches
              ? { harnessMatches: input.harnessMatches }
              : {}),
          }
        : {}),
    } satisfies Prisma.InputJsonObject;
    return queue.enqueue({
      companyId: grant.companyId,
      portal: "TARS",
      kind: input.kind,
      dedupeKey: acceptanceDedupeKey(grant.id, input.kind, randomUUID()),
      payload,
    });
  }

  return {
    issueReadOnlyGrant,
    revokeGrant,
    findActiveGrant,
    resolveBoundGrant,
    enqueueAuthorizedReadJob,
    grantRowToLiveGrant,
  };
}