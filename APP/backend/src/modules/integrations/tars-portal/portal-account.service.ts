import type {
  Prisma,
  PrismaClient,
  TarsPortalAccount,
  TarsPortalKind,
  TarsPortalSessionStatus,
} from "@prisma/client";
import type { Tx } from "src/lib/db/transaction";
import { maskSecret } from "src/modules/integrations/secret-blob";
import {
  decryptTarsPortalPayload,
  decryptTarsPortalSecretBlob,
  encryptTarsPortalPayload,
  encryptTarsPortalSecretBlob,
} from "src/modules/integrations/tars-portal/tars-portal-crypto";

type Db = PrismaClient | Tx;

export interface TarsPortalAccountDto {
  id: string;
  companyId: number;
  portal: TarsPortalKind;
  loginUsername: string | null;
  sessionStatus: TarsPortalSessionStatus;
  sessionExpiresAt: string | null;
  lastLoginAt: string | null;
  lastFailureCode: string | null;
  enabled: boolean;
  dryRun: boolean;
  egressConfig: unknown | null;
  credentialsConfigured: boolean;
  passwordHint: string | null;
}

function toDto(row: TarsPortalAccount): TarsPortalAccountDto {
  const secrets = decryptTarsPortalSecretBlob(row.secretEncrypted);
  const password = secrets.password;
  return {
    id: row.id,
    companyId: row.companyId,
    portal: row.portal,
    loginUsername: row.loginUsername,
    sessionStatus: row.sessionStatus,
    sessionExpiresAt: row.sessionExpiresAt?.toISOString() ?? null,
    lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
    lastFailureCode: row.lastFailureCode,
    enabled: row.enabled,
    dryRun: row.dryRun,
    egressConfig: row.egressConfig,
    credentialsConfigured: Boolean(row.secretEncrypted && row.loginUsername),
    passwordHint: password ? maskSecret(password) : null,
  };
}

export function createPortalAccountService(prisma: Db) {
  async function getAccount(companyId: number, portal: TarsPortalKind): Promise<TarsPortalAccountDto | null> {
    const row = await prisma.tarsPortalAccount.findUnique({
      where: { companyId_portal: { companyId, portal } },
    });
    return row ? toDto(row) : null;
  }

  async function upsertAccount(
    companyId: number,
    portal: TarsPortalKind,
    patch?: Partial<{
      enabled: boolean;
      dryRun: boolean;
      loginUsername: string | null;
      egressConfig: Prisma.InputJsonValue | typeof Prisma.JsonNull;
    }>,
  ): Promise<TarsPortalAccountDto> {
    const row = await prisma.tarsPortalAccount.upsert({
      where: { companyId_portal: { companyId, portal } },
      create: {
        companyId,
        portal,
        enabled: patch?.enabled ?? false,
        dryRun: patch?.dryRun ?? true,
        egressConfig: patch?.egressConfig ?? undefined,
        loginUsername: patch?.loginUsername ?? null,
      },
      update: {
        ...(patch?.enabled !== undefined ? { enabled: patch.enabled } : {}),
        ...(patch?.dryRun !== undefined ? { dryRun: patch.dryRun } : {}),
        ...(patch?.egressConfig !== undefined ? { egressConfig: patch.egressConfig } : {}),
        ...(patch?.loginUsername !== undefined ? { loginUsername: patch.loginUsername } : {}),
      },
    });
    return toDto(row);
  }

  async function setCredentials(
    companyId: number,
    portal: TarsPortalKind,
    input: { username: string; password: string },
  ): Promise<TarsPortalAccountDto> {
    const username = input.username.trim();
    if (!username || !input.password) {
      throw new Error("username and password are required");
    }
    await upsertAccount(companyId, portal, { loginUsername: username });
    const row = await prisma.tarsPortalAccount.update({
      where: { companyId_portal: { companyId, portal } },
      data: { secretEncrypted: encryptTarsPortalSecretBlob({ password: input.password }) },
    });
    return toDto(row);
  }

  /** Internal worker/API only — never expose via staff DTOs or logs. */
  async function getCredentials(
    companyId: number,
    portal: TarsPortalKind,
  ): Promise<{ username: string; password: string } | null> {
    const row = await prisma.tarsPortalAccount.findUnique({
      where: { companyId_portal: { companyId, portal } },
    });
    if (!row?.loginUsername || !row.secretEncrypted) return null;
    const secrets = decryptTarsPortalSecretBlob(row.secretEncrypted);
    const password = secrets.password;
    if (!password) return null;
    return { username: row.loginUsername, password };
  }

  async function saveSession(
    companyId: number,
    portal: TarsPortalKind,
    storageStateJson: string,
  ): Promise<void> {
    await prisma.tarsPortalAccount.update({
      where: { companyId_portal: { companyId, portal } },
      data: { sessionStateEncrypted: encryptTarsPortalPayload(storageStateJson) },
    });
  }

  async function loadSession(companyId: number, portal: TarsPortalKind): Promise<string | null> {
    const row = await prisma.tarsPortalAccount.findUnique({
      where: { companyId_portal: { companyId, portal } },
      select: { sessionStateEncrypted: true },
    });
    if (!row?.sessionStateEncrypted) return null;
    try {
      return decryptTarsPortalPayload(row.sessionStateEncrypted);
    } catch {
      return null;
    }
  }

  async function setSessionStatus(
    companyId: number,
    portal: TarsPortalKind,
    patch: {
      sessionStatus: TarsPortalSessionStatus;
      lastFailureCode?: string | null;
      sessionExpiresAt?: Date | null;
      lastLoginAt?: Date | null;
    },
  ): Promise<void> {
    await prisma.tarsPortalAccount.update({
      where: { companyId_portal: { companyId, portal } },
      data: {
        sessionStatus: patch.sessionStatus,
        ...(patch.lastFailureCode !== undefined ? { lastFailureCode: patch.lastFailureCode } : {}),
        ...(patch.sessionExpiresAt !== undefined ? { sessionExpiresAt: patch.sessionExpiresAt } : {}),
        ...(patch.lastLoginAt !== undefined ? { lastLoginAt: patch.lastLoginAt } : {}),
      },
    });
  }

  async function listAccounts(companyIds?: number[]): Promise<TarsPortalAccountDto[]> {
    const rows = await prisma.tarsPortalAccount.findMany({
      where: companyIds?.length ? { companyId: { in: companyIds } } : undefined,
      orderBy: [{ companyId: "asc" }, { portal: "asc" }],
    });
    return rows.map(toDto);
  }

  return {
    getAccount,
    upsertAccount,
    setCredentials,
    getCredentials,
    saveSession,
    loadSession,
    setSessionStatus,
    listAccounts,
    toDto,
  };
}