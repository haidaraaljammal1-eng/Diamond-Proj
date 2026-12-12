import { env } from "../../config/env.ts";

/**
 * `POST /auth/logout` has no request body. Sending `Content-Type: application/json`
 * with an empty body is rejected by Fastify before the handler runs, so the
 * Auth.js cookie can clear while `authSession.revokedAt` stays null.
 */
export class LogoutBackendError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, status: number) {
    super(code);
    this.name = "LogoutBackendError";
    this.code = code;
    this.status = status;
  }
}

/**
 * Bounded wait for the backend revoke. Logout (including forced staff logout)
 * is best-effort: a hung backend must not wedge the local sign-out.
 */
const REVOKE_TIMEOUT_MS = 5_000;

export async function revokeBackendSession(
  accessToken: string,
  fetchImpl: typeof fetch = fetch,
  apiUrl: string = env.apiUrl,
): Promise<void> {
  let response: Response;
  try {
    response = await fetchImpl(`${apiUrl}/auth/logout`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      cache: "no-store",
      signal: AbortSignal.timeout(REVOKE_TIMEOUT_MS),
    });
  } catch {
    throw new LogoutBackendError("LOGOUT_BACKEND_FAILED", 0);
  }

  const raw = await response.text();
  let payload: { data?: { message?: string }; error?: { code?: string } } | undefined;
  try {
    payload = raw
      ? (JSON.parse(raw) as { data?: { message?: string }; error?: { code?: string } })
      : undefined;
  } catch {
    payload = undefined;
  }

  if (!response.ok || !payload?.data) {
    throw new LogoutBackendError(
      payload?.error?.code ?? `HTTP_${response.status}`,
      response.status,
    );
  }
}
