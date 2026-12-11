export function isTrustedPortalNavigation(resolvedBaseUrl: string, urlString: string): boolean {
  try {
    return new URL(urlString).origin === new URL(resolvedBaseUrl).origin;
  } catch {
    return false;
  }
}
