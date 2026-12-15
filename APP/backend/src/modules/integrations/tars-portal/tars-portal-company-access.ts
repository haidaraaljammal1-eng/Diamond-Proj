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
  if (!accessibleCompanyIdsForTars(user, [companyId]).length) throw AppError.forbidden();
}
// No user-to-operating-company relation exists in this schema. Explicit server assignments
// narrow existing RBAC. They never grant an operation or management permission.
export function assignedCompanies(userId: number): number[] {
  try {
    const list = JSON.parse(process.env.TARS_OPERATOR_COMPANIES ?? "{}")[String(userId)];
    return Array.isArray(list) && list.every((n) => Number.isSafeInteger(n) && n > 0) ? list : [];
  } catch {
    return [];
  }
}
export function accessibleCompanyIdsForTars(user: AuthUser, ids: number[]) {
  if (user.isSystemAdmin) return ids;
  if (!hasPermission(user, PERMISSIONS.TARS_MANAGE) && !hasPermission(user, PERMISSIONS.TARS_OPERATE))
    return [];
  const allowed = assignedCompanies(user.id);
  return ids.filter((id) => allowed.includes(id));
}
