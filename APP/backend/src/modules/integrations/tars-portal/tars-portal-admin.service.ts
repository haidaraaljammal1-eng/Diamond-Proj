import type { FastifyInstance } from "fastify";
import type { TarsPortalKind } from "@prisma/client";
import type { AuthUser } from "src/lib/context/auth-context";
import { createPortalAccountService } from "src/modules/integrations/tars-portal/portal-account.service";
import { createPortalJobQueue } from "src/modules/integrations/tars-portal/portal-job.queue";
import { storeStaffLoginOtp } from "src/modules/integrations/tars-portal/portal-login-otp";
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
    const allowed = new Set(accessibleCompanyIdsForTars(user, companies.map((c) => c.id)));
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
    const activeJob = new Map(
      waitingJobs.map((j) => [jobKey(j.companyId, j.portal), j.id]),
    );

    const otpExpiry = new Map(
      rawRows.map((r) => [
        jobKey(r.companyId, r.portal),
        r.loginOtpExpiresAt?.toISOString() ?? null,
      ]),
    );

    const egressByKey = new Map(
      rawRows.map((r) => [`${r.companyId}:${r.portal}`, r.egressConfig]),
    );

    return rows
      .filter((row) => allowed.has(row.companyId))
      .map((row) => {
        const company = companyById.get(row.companyId);
        const egressBlocked = portalEgressSessionFailure(
          egressByKey.get(`${row.companyId}:${row.portal}`),
        );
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
          loginUsername: row.loginUsername,
          passwordHint: row.passwordHint,
          loginOtpExpiresAt: otpExpiry.get(jobKey(row.companyId, row.portal)) ?? null,
          activeLoginJobId: activeJob.get(jobKey(row.companyId, row.portal)) ?? null,
        };
      });
  }

  async function enqueueLogin(user: AuthUser, companyId: number, portal: TarsPortalKind) {
    await assertTarsCompanyAccess(prisma, user, companyId);
    const company = await prisma.operatingCompany.findUniqueOrThrow({
      where: { id: companyId },
      select: { code: true },
    });
    await accounts.upsertAccount(companyId, portal, { enabled: true });
    const baseUrl = resolvePortalBaseUrl(company.code);
    const job = await queue.enqueue({
      companyId,
      portal,
      kind: "LOGIN",
      dedupeKey: `LOGIN:manual:${companyId}:${portal}:${Date.now()}`,
      payload: baseUrl ? { portalBaseUrl: baseUrl } : {},
    });
    await accounts.setSessionStatus(companyId, portal, { sessionStatus: "LOGGING_IN" });
    return { jobId: job.id };
  }

  async function submitOtp(user: AuthUser, companyId: number, portal: TarsPortalKind, code: string) {
    await assertTarsCompanyAccess(prisma, user, companyId);
    const expiresAt = await storeStaffLoginOtp(prisma, companyId, portal, code);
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