import { chromium, type Browser, type BrowserContext, type BrowserContextOptions } from "playwright";
import type { TarsPortalKind } from "@prisma/client";
import { env } from "src/config/env";

declare const DIAMOND_ACCEPTANCE: boolean;
const packagedRoutes: {
  allowPackagedRequest: (route: import("playwright").Route) => Promise<boolean>;
  allowPackagedRedirect: (current: URL, location: string) => boolean;
} =
  typeof DIAMOND_ACCEPTANCE !== "undefined" && DIAMOND_ACCEPTANCE
    ? require("./packaged-route-acceptance")
    : require("./packaged-route-demo");

const contexts = new Map<string, BrowserContext>();
let browser: Browser | undefined;

function contextKey(companyId: number, portal: TarsPortalKind): string {
  return `${companyId}:${portal}`;
}

async function ensureBrowser(): Promise<Browser> {
  if (!browser) {
    const proxy = env.TARS_PORTAL_PROXY_URL?.trim() || undefined;
    browser = await chromium.launch({
      headless: true,
      proxy: proxy ? { server: proxy } : undefined,
    });
    const current = browser;
    current.once("disconnected", () => {
      if (current === browser) { contexts.clear(); browser = undefined; }
    });
  }
  return browser;
}

export async function getCompanyPortalContext(input: {
  companyId: number;
  portal: TarsPortalKind;
  storageStateJson?: string | null;
}): Promise<BrowserContext> {
  const key = contextKey(input.companyId, input.portal);
  const existing = contexts.get(key);
  if (existing) return existing;

  const b = await ensureBrowser();
  const context = await b.newContext({
    serviceWorkers: "block", locale: "en-AE",
    timezoneId: "Asia/Dubai",
    storageState: input.storageStateJson
      ? (JSON.parse(input.storageStateJson) as BrowserContextOptions["storageState"])
      : undefined,
  });
  context.once("close", () => { if (contexts.get(key) === context) contexts.delete(key); });
  if (process.env.DIAMOND_INSTANCE) {
    await context.routeWebSocket("**/*", socket => socket.close());
    await context.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (!(await packagedRoutes.allowPackagedRequest(route))) return route.abort();
      // Automatic redirects can bypass the first route handler.
      try {
        const response=await route.fetch({maxRedirects:0,timeout:15000});
        if(response.status()>=300&&response.status()<400){
          if(!packagedRoutes.allowPackagedRedirect(url, response.headers().location??""))return await route.abort();
        }
        await route.fulfill({response});
      }catch{await route.abort().catch(()=>undefined)}
    });
  }
  contexts.set(key, context);
  return context;
}

export async function saveContextStorage(context: BrowserContext): Promise<string> {
  const state = await context.storageState();
  return JSON.stringify(state);
}

export async function shutdownBrowserContexts(): Promise<void> {
  for (const ctx of contexts.values()) {
    await ctx.close().catch(() => undefined);
  }
  contexts.clear();
  if (browser) {
    await browser.close().catch(() => undefined);
    browser = undefined;
  }
}
