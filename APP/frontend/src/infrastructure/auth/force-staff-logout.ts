import { STAFF_REAUTH_QUERY } from "./staff-login-guard.ts";
import { revokeBackendSession } from "./revoke-backend-session.ts";

/** Target URL after clearing the Auth.js session (full navigation, not router.refresh). */
export function staffLoginRedirectPath(
  locale: "ar" | "en",
  reauth = true,
): string {
  const base = `/${locale}/login`;
  return reauth ? `${base}?${STAFF_REAUTH_QUERY}=1` : base;
}

type StaffLogoutDeps = {
  accessToken?: string;
  signOut: () => Promise<unknown>;
  revoke?: (accessToken: string) => Promise<void>;
};

async function readAccessToken(): Promise<string | undefined> {
  if (typeof window === "undefined") return undefined;
  try {
    const response = await fetch("/api/auth/session", {
      credentials: "include",
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) return undefined;
    const session = (await response.json()) as { accessToken?: string };
    return session.accessToken;
  } catch {
    return undefined;
  }
}

let logoutInFlight: Promise<void> | null = null;

export async function forceStaffLogout(
  locale: "ar" | "en",
  _options?: { requireBackendRevoke?: boolean },
  partialDeps?: Partial<StaffLogoutDeps>,
): Promise<void> {
  if (typeof window === "undefined") return;
  if (logoutInFlight) return logoutInFlight;
  logoutInFlight = runStaffLogout(locale, partialDeps).finally(() => {
    logoutInFlight = null;
  });
  return logoutInFlight;
}

async function runStaffLogout(
  locale: "ar" | "en",
  partialDeps?: Partial<StaffLogoutDeps>,
): Promise<void> {
  const target = staffLoginRedirectPath(locale);
  const deps: StaffLogoutDeps = {
    accessToken: partialDeps?.accessToken,
    signOut:
      partialDeps?.signOut ??
      (async () => {
        const { signOut } = await import("next-auth/react");
        await signOut({ redirect: false });
      }),
    revoke: partialDeps?.revoke,
  };

  try {
    if (!deps.accessToken) {
      deps.accessToken = await readAccessToken();
    }
    if (deps.accessToken) {
      await (deps.revoke ?? revokeBackendSession)(deps.accessToken).catch(() => undefined);
    }
    await deps.signOut();
  } catch {
    /* frontend session still clears below */
  }
  window.location.replace(target);
}