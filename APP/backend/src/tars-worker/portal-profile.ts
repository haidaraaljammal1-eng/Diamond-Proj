import { TARS_IDP_ORIGIN, TARS_REAL_PORTAL_ORIGIN } from "src/tars-worker/selectors/tars-real.registry";
import { areTarsLiveSelectorsConfigured } from "src/tars-worker/selectors/load";

export type SyntheticPortalProfile = {
  kind: "synthetic";
  origins: string[];
  login: string;
  dashboard: string;
  challenge: string;
  authenticated: string;
  expired: string;
  rejected: string;
  sms: string;
  email: string;
  send: string;
  blocks: ReadonlyArray<readonly [string, string]>;
};

export type RealPortalProfile = {
  kind: "real";
  portalOrigin: string;
  idpOrigins: string[];
  dashboardPath: string;
  contractsPath: string;
  createPath: string;
  authenticatedSelectorKey: string;
  logoutSelectorKey: string;
  dashboardHeadingSelectorKey: string;
  blocks: ReadonlyArray<readonly [string, string]>;
};

export type PortalProfile = SyntheticPortalProfile | RealPortalProfile;

/** Loopback fake portal profile (tests and DEMO only). */
export function fixtureProfile(base: string): SyntheticPortalProfile | null {
  const u = new URL(base);
  if (
    process.env.NODE_ENV !== "test" ||
    Number(u.port) < 1024 ||
    u.protocol !== "http:" ||
    !["localhost", "127.0.0.1"].includes(u.hostname) ||
    u.username ||
    u.password ||
    u.pathname !== "/" ||
    u.search ||
    u.hash
  )
    return null;
  return {
    kind: "synthetic",
    origins: [u.origin],
    login: "/",
    dashboard: "/home",
    challenge: "/otp",
    authenticated: '[data-testid="session-active"]',
    expired: '[data-testid="session-expired"]',
    rejected: '[data-testid="otp-error"]',
    sms: "#staff-sms",
    email: "#staff-email",
    send: "#staff-send",
    blocks: [
      ["#challenge-human", "HUMAN_VERIFICATION_REQUIRED"],
      ["#challenge-locked", "AUTH_LOCKED"],
      ["#challenge-rate", "AUTH_RATE_LIMITED"],
      ["#challenge-expired", "PORTAL_LOGIN_OTP_TIMEOUT"],
    ],
  };
}

function trustedRealPortalOrigin(baseUrl: string): string | null {
  let host: string;
  try {
    host = new URL(baseUrl).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (host === "tars.rta.ae") return TARS_REAL_PORTAL_ORIGIN;
  const elite = process.env.TARS_ELITE_BASE_URL?.trim();
  const unique = process.env.TARS_UNIQUE_BASE_URL?.trim();
  for (const trusted of [elite, unique]) {
    if (!trusted) continue;
    try {
      if (new URL(trusted).hostname.toLowerCase() === host) return new URL(trusted).origin;
    } catch {
      /* ignore */
    }
  }
  return null;
}

export function realTarsProfile(baseUrl: string): RealPortalProfile | null {
  const origin = trustedRealPortalOrigin(baseUrl);
  if (!origin || !areTarsLiveSelectorsConfigured()) return null;
  return {
    kind: "real",
    portalOrigin: origin,
    idpOrigins: [TARS_IDP_ORIGIN],
    dashboardPath: "/apps/business/en/dashboard",
    contractsPath: "/apps/business/en/rentals",
    createPath: "/apps/business/en/rentals/new",
    authenticatedSelectorKey: "dashboardHeading",
    logoutSelectorKey: "logoutControl",
    dashboardHeadingSelectorKey: "dashboardHeading",
    blocks: [],
  };
}

export function resolvePortalProfile(baseUrl: string): PortalProfile | null {
  return fixtureProfile(baseUrl) ?? realTarsProfile(baseUrl);
}

export function portalProfileOrigins(profile: PortalProfile): string[] {
  if (profile.kind === "synthetic") return profile.origins;
  return [profile.portalOrigin, ...profile.idpOrigins];
}

export function rentalDetailPath(did: string): string {
  return `/apps/business/en/rentals/B2C:${encodeURIComponent(did)}`;
}

export function rentalUpdatePath(did: string): string {
  return `/apps/business/en/rentals/B2C:${encodeURIComponent(did)}/editB2C`;
}

export function rentalClosePath(did: string): string {
  return `/apps/business/en/rentals/B2C:${encodeURIComponent(did)}/close`;
}