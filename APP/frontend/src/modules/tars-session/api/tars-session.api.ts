import { apiRequest } from "@/infrastructure/api/client";
import type { TarsPortalKind, TarsSessionRow } from "../types/tars-session.types";

const BASE = "/integrations/tars";

export async function listTarsSessions(): Promise<TarsSessionRow[]> {
  const res = await apiRequest<TarsSessionRow[]>(`${BASE}/sessions`);
  return res.data;
}

export async function enqueueTarsLogin(
  companyId: number,
  portal: TarsPortalKind,
): Promise<{ jobId: string }> {
  const res = await apiRequest<{ jobId: string }>(`${BASE}/sessions/${companyId}/${portal}/login`, {
    method: "POST",
  });
  return res.data;
}

export async function submitTarsLoginOtp(
  companyId: number,
  portal: TarsPortalKind,
  code: string,
  challengeId: string,
): Promise<{ expiresAt: string }> {
  const res = await apiRequest<{ expiresAt: string }>(`${BASE}/sessions/${companyId}/${portal}/otp`, {
    method: "POST",
    body: { code, challengeId },
  });
  return res.data;
}

export async function updateTarsAccount(
  companyId: number,
  portal: TarsPortalKind,
  body: {
    enabled?: boolean;
    dryRun?: boolean;
    loginUsername?: string;
    password?: string;
  },
): Promise<TarsSessionRow> {
  const res = await apiRequest<TarsSessionRow>(`${BASE}/accounts/${companyId}/${portal}`, {
    method: "PUT",
    body,
  });
  return res.data;
}
