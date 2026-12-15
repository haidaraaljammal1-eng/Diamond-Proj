import type { Route } from "playwright";

const paths = ["/", "/geo", "/home", "/otp", "/contract", "/fines", "/salik-trips", "/salik-export"];

export async function allowPackagedRequest(route: Route): Promise<boolean> {
  const url = new URL(route.request().url());
  return (
    url.origin === "http://127.0.0.1:18787" &&
    paths.includes(url.pathname) &&
    !route.request().redirectedFrom() &&
    route.request().method() === "GET"
  );
}

export function allowPackagedRedirect(): boolean {
  return false;
}