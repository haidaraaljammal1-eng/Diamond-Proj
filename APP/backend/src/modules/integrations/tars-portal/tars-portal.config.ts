import { env } from "src/config/env";

// Explicit access only: proxy credentials must not be enumerable/serialized.
const proxyUrl = env.TARS_PORTAL_PROXY_URL || null;
const config = {
  enabled: env.TARS_PORTAL_ENABLED,
  requireRenterOtp: env.TARS_PORTAL_REQUIRE_RENTER_OTP,
  finesEnabled: env.TARS_PORTAL_FINES_ENABLED,
  dryRunDefault: env.TARS_PORTAL_DRY_RUN_DEFAULT,
  expectCountry: env.TARS_EGRESS_EXPECT_COUNTRY,
  transport: env.TARS_WORKER_TRANSPORT,
  workerApiUrl: env.TARS_WORKER_API_URL || null,
  concurrency: env.TARS_WORKER_CONCURRENCY,
  describeProxy(): string | null {
    return proxyUrl ? new URL(proxyUrl).host : null;
  },
};
const frozenConfig = Object.freeze(Object.defineProperty(config, "proxyUrl", {
  value: proxyUrl, enumerable: false, writable: false, configurable: false,
}) as typeof config & { readonly proxyUrl: string | null });

export function getTarsPortalConfig() {
  return frozenConfig;
}

// P2 will add account persistence; until then all companies are inactive.
export function isPortalActiveFor(_companyCode: string): boolean {
  return false;
}
