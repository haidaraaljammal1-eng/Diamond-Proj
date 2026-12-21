import type { PrismaClient } from "@prisma/client";
import { PERMISSIONS } from "src/constants/permissions";
import { hasAnyPermission, type AuthUser } from "src/lib/context/auth-context";
import { resolveEffectivePermissions } from "src/lib/rbac/effective-permissions";
import {
  assertFunctionalRouteAuthorization,
  isFunctionalRbacV2Enabled,
} from "src/lib/rbac/functional-permissions/enforcement";
import { resolveRouteFunctionalRequirement } from "src/lib/rbac/functional-permissions/route-requirements";
import { isExpired } from "src/lib/security/tokens";

export const WHATSAPP_REALTIME_ACCESS_RECHECK_MS = 60_000;

const STREAM_OPERATION_ID = "streamWhatsAppRealtime";

/**
 * An open SSE stream outlives the request that authorized it. Re-applies the same checks
 * as the access hook and route guard against the database, so logout, a revoked session,
 * a suspended account or a removed WhatsApp grant ends the stream.
 */
export async function isWhatsAppRealtimeAccessLive(
  prisma: Pick<PrismaClient, "authSession" | "user">,
  subscriber: Pick<AuthUser, "id" | "sessionId">,
): Promise<boolean> {
  if (!subscriber.sessionId) return false;
  const session = await prisma.authSession.findUnique({
    where: { id: subscriber.sessionId },
    select: { userId: true, revokedAt: true, expiresAt: true },
  });
  if (!session || session.userId !== subscriber.id || session.revokedAt !== null || isExpired(session.expiresAt)) {
    return false;
  }
  const user = await prisma.user.findUnique({
    where: { id: subscriber.id },
    select: {
      id: true,
      email: true,
      status: true,
      roles: {
        select: {
          role: {
            select: {
              key: true,
              isSystem: true,
              permissions: { select: { permission: { select: { key: true } } } },
            },
          },
        },
      },
    },
  });
  if (!user || user.status === "SUSPENDED" || user.status === "PENDING") return false;
  const roleGrants = user.roles.map((ur) => ur.role);
  const { permissions, isSystemAdmin } = resolveEffectivePermissions(roleGrants);
  const auth: AuthUser = {
    id: user.id,
    email: user.email,
    status: user.status,
    permissions,
    roleKeys: roleGrants.map((role) => role.key),
    isSystemAdmin,
    sessionId: subscriber.sessionId,
  };
  if (isFunctionalRbacV2Enabled()) {
    const requirement = resolveRouteFunctionalRequirement(STREAM_OPERATION_ID);
    if (requirement) {
      try {
        assertFunctionalRouteAuthorization(auth, requirement);
        return true;
      } catch {
        return false;
      }
    }
  }
  return hasAnyPermission(auth, [PERMISSIONS.WHATSAPP_READ]);
}
