import { Prisma, type PrismaClient } from "@prisma/client";
import { MANUAL_REGISTRATION_LOCK_NS } from "src/modules/contracts/manual-registration.constants";
import type { AuthUser } from "src/lib/context/auth-context";
import { hasPermission } from "src/lib/context/auth-context";
import { PERMISSIONS } from "src/constants/permissions";
import { ErrorCode } from "src/constants/error-codes";
import { AppError } from "src/lib/errors/app-error";
import { withTransaction, type Tx } from "src/lib/db/transaction";
import { acquireAdvisoryLock } from "src/lib/db/advisory-lock";
import {
  isFunctionalRbacV2Enabled,
  hasFunctionalCapability,
} from "src/lib/rbac/functional-permissions/enforcement";
import { FN } from "src/lib/rbac/functional-permissions/keys";
import { portalGloballyEnabled } from "src/modules/integrations/tars-portal/portal-active.cache";
import {
  mapCreateRentalInput,
  TARS_CONTRACT_INCLUDE,
} from "src/modules/integrations/tars/tars.mapper";
import { maskIp, sanitizeForAudit } from "src/lib/security/redact";

type AuditRequest = { id: string; ip: string };
type Scope = { assignedEmployeeUserId: number | null; createdByUserId: number };

export function manualRegistrationScope(
  user: Pick<AuthUser, "id" | "isSystemAdmin">,
): Prisma.ContractWhereInput {
  return user.isSystemAdmin
    ? {}
    : {
        OR: [
          { assignedEmployeeUserId: user.id },
          { assignedEmployeeUserId: null, createdByUserId: user.id },
        ],
      };
}

export function canAccessManualRegistration(
  user: Pick<AuthUser, "id" | "isSystemAdmin">,
  row: Scope,
): boolean {
  return (
    user.isSystemAdmin || (row.assignedEmployeeUserId ?? row.createdByUserId) === user.id
  );
}

function canRecord(user: AuthUser): boolean {
  if (user.isSystemAdmin) return true;
  return isFunctionalRbacV2Enabled()
    ? hasFunctionalCapability(user, FN.contracts.viewPage) &&
        hasFunctionalCapability(user, FN.contracts.operationsClosure)
    : hasPermission(user, PERMISSIONS.CONTRACTS_READ) &&
        hasPermission(user, PERMISSIONS.CONTRACTS_CAR_OUT);
}

function conflict(reason: string, message: string) {
  return new AppError({ code: ErrorCode.CONFLICT, message, context: { reason } });
}

async function inspect(db: Tx, id: string, user: AuthUser) {
  const row = await db.contract.findFirst({
    where: { id, ...manualRegistrationScope(user) },
    include: TARS_CONTRACT_INCLUDE,
  });
  if (!row || !canAccessManualRegistration(user, row))
    throw AppError.notFound("Contract not found");
  const company = await db.operatingCompany.findUnique({
    where: { id: row.companyId },
    select: { isActive: true },
  });
  if (!company?.isActive) throw AppError.notFound("Contract not found");
  const existing = {
    reference: row.manualTarsReference,
    recordedAt: row.manualTarsRecordedAt,
  };
  if (existing.reference)
    return {
      companyId: row.companyId,
      view: { status: "RECORDED" as const, ...existing, missing: [], canRecord: false },
    };
  let available =
    Boolean(row.carOut) &&
    !portalGloballyEnabled() &&
    !row.tarsIntegration?.externalRentalDid &&
    !row.tarsIntegration?.externalContractId;
  if (available) {
    // Any prior create history can include an uncertain external result. Do not
    // advise staff to create another external registration in that situation.
    const job = await db.tarsPortalJob.findFirst({
      where: { contractId: id, kind: "CREATE_RENTAL" },
      select: { id: true },
    });
    const op =
      !job &&
      (await db.tarsOperation.findFirst({
        where: {
          contractId: id,
          operationType: { in: ["CREATE_RENTAL", "REGISTER_CONTRACT"] },
        },
        select: { id: true },
      }));
    available = !job && !op;
  }
  const missing = available ? mapCreateRentalInput(row).missing : [];
  if (available && !row.endAt) missing.push("agreement.endAt");
  return {
    companyId: row.companyId,
    view: {
      status: available ? ("PENDING" as const) : ("UNAVAILABLE" as const),
      ...existing,
      missing,
      canRecord: available && canRecord(user),
    },
  };
}

export function createManualRegistrationService(prisma: PrismaClient) {
  return {
    async get(id: string, user: AuthUser) {
      return (await inspect(prisma, id, user)).view;
    },
    async record(id: string, reference: string, user: AuthUser, request: AuditRequest) {
      if (!canRecord(user)) throw AppError.forbidden();
      try {
        return await withTransaction(prisma, async (tx) => {
          await acquireAdvisoryLock(tx, MANUAL_REGISTRATION_LOCK_NS, id);
          const { companyId, view } = await inspect(tx, id, user);
          if (view.reference === reference) return view;
          if (view.status === "RECORDED")
            throw conflict(
              "MANUAL_REFERENCE_EXISTS",
              "A manual reference is already recorded; it cannot be replaced here",
            );
          if (!view.canRecord)
            throw conflict(
              "MANUAL_REGISTRATION_UNAVAILABLE",
              "Manual registration is unavailable for this contract",
            );
          const recordedAt = new Date();
          const updated = await tx.contract.updateMany({
            where: {
              id,
              companyId,
              ...manualRegistrationScope(user),
              manualTarsReference: null,
            },
            data: { manualTarsReference: reference, manualTarsRecordedAt: recordedAt },
          });
          if (updated.count !== 1) throw AppError.modified();
          await tx.auditLog.create({
            data: {
              actorUserId: user.id,
              action: "contract.manual_tars_reference_recorded",
              entityType: "contract",
              entityId: id,
              metadata: sanitizeForAudit({
                companyId,
                source: "staff_attested",
              }) as Prisma.InputJsonObject,
              requestId: request.id,
              ip: maskIp(request.ip) ?? null,
            },
          });
          return {
            status: "RECORDED" as const,
            reference,
            recordedAt,
            missing: [],
            canRecord: false,
          };
        });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002"
        ) {
          throw conflict(
            "MANUAL_REFERENCE_IN_USE",
            "This reference is already recorded for another contract in this company",
          );
        }
        throw error;
      }
    },
  };
}
