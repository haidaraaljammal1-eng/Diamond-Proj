import type { PrismaClient } from "@prisma/client";
import type { AuthUser } from "src/lib/context/auth-context";
import { hasPermission } from "src/lib/context/auth-context";
import { PERMISSIONS } from "src/constants/permissions";
import { AppError } from "src/lib/errors/app-error";
import { ErrorCode } from "src/constants/error-codes";

export async function assertTarsCompanyAccess(
  prisma: PrismaClient,
  user: AuthUser,
  companyId: number,
): Promise<void> {
  const company = await prisma.operatingCompany.findUnique({
    where: { id: companyId },
    select: { id: true, isActive: true },
  });
  if (!company?.isActive) {
    throw new AppError({
      code: ErrorCode.NOT_FOUND,
      message: "Operating company not found",
    });
  }
  if (user.isSystemAdmin || hasPermission(user, PERMISSIONS.TARS_MANAGE)) return;
  if (!hasPermission(user, PERMISSIONS.TARS_OPERATE)) {
    throw AppError.forbidden();
  }
}

export function accessibleCompanyIdsForTars(user: AuthUser, allCompanyIds: number[]): number[] {
  if (user.isSystemAdmin || hasPermission(user, PERMISSIONS.TARS_MANAGE)) return allCompanyIds;
  if (hasPermission(user, PERMISSIONS.TARS_OPERATE)) return allCompanyIds;
  return [];
}