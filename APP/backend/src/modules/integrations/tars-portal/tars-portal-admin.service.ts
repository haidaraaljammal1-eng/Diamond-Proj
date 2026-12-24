import { AppError } from "src/lib/errors/app-error";
import { PERMISSIONS } from "src/constants/permissions";
import { hasPermission } from "src/lib/context/auth-context";
import type { FastifyInstance } from "fastify";
import type { TarsPortalKind } from "@prisma/client";
import type { AuthUser } from "src/lib/context/auth-context";
import { createPortalAccountService } from "src/modules/integrations/tars-portal/portal-account.service";
import { createPortalJobQueue } from "src/modules/integrations/tars-portal/portal-job.queue";
import {
  currentChallenge,
  storeStaffLoginOtp,
} from "src/modules/integrations/tars-portal/portal-login-otp";
import { resolvePortalBaseUrl } from "src/modules/integrations/tars-portal/portal-base-url";
import { portalEgressSessionFailure } from "src/modules/integrations/tars-portal/portal-egress.state";
import {
  accessibleCompanyIdsForTars,
  assertTarsCompanyAccess,
} from "src/modules/integrations/tars-portal/tars-portal-company-access";

export function createTarsPortalAdminService(app: FastifyInstance) {
  const prisma = app.prisma;
  const accounts = createPortalAccountService(prisma);
  const queue = createPortalJobQueue(prisma);

  async function listSessions(user: AuthUser) {
    const companies = await prisma.operatingCompany.findMany({
      where: { isActive: true },
      select: { id: true, code: true, legalNameEn: true },
      orderBy: { id: "asc" },
    });
    const allowed = new Set(
      accessibleCompanyIdsForTars(
        user,
        companies.map((c) => c.id),
      ),
    );
    const rawRows = await prisma.tarsPortalAccount.findMany({
      where: { companyId: { in: [...allowed] } },
      orderBy: [{ companyId: "asc" }, { portal: "asc" }],
    });
    const rows = rawRows.map((row) => accounts.toDto(row));
    const companyById = new Map(companies.map((c) => [c.id, c]));
    const waitingJobs = await prisma.tarsPortalJob.findMany({
      where: {
        companyId: { in: [...allowed] },
        kind: "LOGIN",
        status: { in: ["RUNNING", "WAITING_OTP", "QUEUED"] },
      },
      select: { id: true, companyId: true, portal: true, status: true },
    });
    const jobKey = (companyId: number, portal: TarsPortalKind) => `${companyId}:${portal}`;
    const activeJob = new Map(waitingJobs.map((j) => [jobKey(j.companyId, j.portal), j.id]));

    const egressByKey = new Map(rawRows.map((r) => [`${r.companyId}:${r.portal}`, r.egressConfig]));

    return Promise.all(
      rows
        .filter((row) => allowed.has(row.companyId))
        .map(async (row) => {
          const operate = hasPermission(user, PERMISSIONS.TARS_OPERATE);
          const challenge = operate ? await currentChallenge(prisma, row.companyId, row.portal) : null;
          const company = companyById.get(row.companyId);
          const egressBlocked =
            row.portal === "TARS"
              ? portalEgressSessionFailure(
                  egressByKey.get(`${row.companyId}:${row.portal}`),
                )
              : null;
          return {
            companyId: row.companyId,
            companyCode: company?.code ?? "",
            companyName: company?.legalNameEn ?? "",
            portal: row.portal,
            sessionStatus: egressBlocked ? "ERROR" : row.sessionStatus,
            sessionExpiresAt: row.sessionExpiresAt,
            lastLoginAt: row.lastLoginAt,
            lastFailureCode: egressBlocked ?? row.lastFailureCode,
            enabled: row.enabled,
            dryRun: row.dryRun,
            credentialsConfigured: row.credentialsConfigured,
            loginUsername: hasPermission(user, PERMISSIONS.TARS_MANAGE) ? row.loginUsername : null,
            passwordHint: null,
            loginOtpExpiresAt: operate
              ? (challenge?.expiresAt ??
                (row.sessionStatus === "WAITING_OTP"
                  ? (rawRows
                      .find((r) => r.companyId === row.companyId && r.portal === row.portal)
                      ?.loginOtpExpiresAt?.toISOString() ?? null)
                  : null))
              : null,
            maskedDestination: challenge?.destination ?? null,
            challengeId: challenge?.challengeId ?? null,
            otpState: challenge?.state ?? null,
            activeLoginJobId: activeJob.get(jobKey(row.companyId, row.portal)) ?? null,
          };
        }),
    );
  }

  async function enqueueLogin(user: AuthUser, companyId: number, portal: TarsPortalKind) {
    await assertTarsCompanyAccess(prisma, user, companyId);
    const company = await prisma.operatingCompany.findUniqueOrThrow({
      where: { id: companyId },
      select: { code: true },
    });
    const account = await accounts.getAccount(companyId, portal);
    if (!account?.enabled || !account.credentialsConfigured) throw AppError.forbidden();
    const active = await prisma.tarsPortalJob.findFirst({
      where: {
        companyId,
        portal,
        OR: [{ kind: "LOGIN", status: "QUEUED" }, { status: { in: ["RUNNING", "WAITING_OTP"] } }],
      },
    });
    if (active) return { jobId: active.id };
    const baseUrl = resolvePortalBaseUrl(company.code);
    const job = await queue.enqueue({
      companyId,
      portal,
      kind: "LOGIN",
      dedupeKey: `LOGIN:manual:${companyId}:${portal}:${Math.floor(Date.now() / 180000)}`,
      payload: baseUrl ? { portalBaseUrl: baseUrl } : {},
    });
    if (job.status !== "QUEUED") throw AppError.forbidden();
    return { jobId: job.id };
  }

  async function submitOtp(
    user: AuthUser,
    companyId: number,
    portal: TarsPortalKind,
    code: string,
    challengeId: string,
  ) {
    await assertTarsCompanyAccess(prisma, user, companyId);
    if (!hasPermission(user, PERMISSIONS.TARS_OPERATE)) throw AppError.forbidden();
    const expiresAt = await storeStaffLoginOtp(prisma, companyId, portal, code, challengeId);
    return { expiresAt: expiresAt.toISOString() };
  }

  async function putAccount(
    user: AuthUser,
    companyId: number,
    portal: TarsPortalKind,
    body: { enabled?: boolean; dryRun?: boolean; loginUsername?: string; password?: string },
  ) {
    await assertTarsCompanyAccess(prisma, user, companyId);
    if (body.password !== undefined) {
      const username =
        body.loginUsername ?? (await accounts.getAccount(companyId, portal))?.loginUsername;
      if (!username) {
        throw new Error("loginUsername is required when setting password");
      }
      await accounts.setCredentials(companyId, portal, { username, password: body.password });
    }
    return accounts.upsertAccount(companyId, portal, {
      ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
      ...(body.dryRun !== undefined ? { dryRun: body.dryRun } : {}),
      ...(body.loginUsername !== undefined ? { loginUsername: body.loginUsername } : {}),
    });
  }

  return { listSessions, enqueueLogin, submitOtp, putAccount, listAccounts: accounts.listAccounts };
}
