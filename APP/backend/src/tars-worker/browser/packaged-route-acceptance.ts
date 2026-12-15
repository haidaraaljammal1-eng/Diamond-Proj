import type { Route } from "playwright";

export async function allowPackagedRequest(route: Route): Promise<boolean> {
  const url = new URL(route.request().url());
  return url.protocol === "https:" && (url.hostname === "tars.rta.ae" || url.hostname === "login.rta.ae");
}

export function allowPackagedRedirect(current: URL, location: string): boolean {
  try {
    const next = new URL(location, current);
    return next.protocol === "https:" && (next.hostname === "tars.rta.ae" || next.hostname === "login.rta.ae");
  } catch {
    return false;
  }
}