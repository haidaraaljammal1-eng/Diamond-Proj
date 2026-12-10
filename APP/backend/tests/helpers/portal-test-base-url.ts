export function enableTestPortalBaseUrl(baseUrl: string): void {
  process.env.TARS_PORTAL_ALLOW_TEST_BASE_URL_OVERRIDE = "true";
  const host = new URL(baseUrl).host.toLowerCase();
  const existing = process.env.TARS_PORTAL_TEST_BASE_URL_ALLOWLIST?.trim();
  const hosts = new Set(
    (existing ? existing.split(",") : [])
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
  );
  hosts.add(host);
  process.env.TARS_PORTAL_TEST_BASE_URL_ALLOWLIST = [...hosts].join(",");
}