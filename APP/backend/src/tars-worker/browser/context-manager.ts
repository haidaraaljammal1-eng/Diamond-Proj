import { chromium, type Browser, type BrowserContext, type BrowserContextOptions } from "playwright";
import type { TarsPortalKind } from "@prisma/client";
import { env } from "src/config/env";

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
    locale: "en-AE",
    timezoneId: "Asia/Dubai",
    storageState: input.storageStateJson
      ? (JSON.parse(input.storageStateJson) as BrowserContextOptions["storageState"])
      : undefined,
  });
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