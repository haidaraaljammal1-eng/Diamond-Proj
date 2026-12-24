import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { approved, login, portal } from "./parse";
import {
  extractParking,
  extractPendingTolls,
  extractTollTrips,
  extractViolations,
  loginIfNeeded,
  readAccountIdentity,
  readBalanceFils,
} from "./extract";
import { SALIK_DOM as dom } from "./selectors";
import type { RecordRow } from "../../modules/integrations/tars-portal/salik/read-model";
import type { SalikFeedDiagnostic } from "../../modules/integrations/tars-portal/salik/diagnostics";
import { mapSalikErrorCode } from "../../modules/integrations/tars-portal/salik/diagnostics";

export type ReadPermit = {
  id: string;
  account: string;
  companyId: number;
  username: string;
  password: string;
  tripRangeDays: 7 | 30;
};
export type Observation = {
  balance?: number;
  file?: string;
  count?: number;
  tripRangeDays?: 7 | 30;
  pending?: RecordRow[];
  parking?: RecordRow[];
  violations?: RecordRow[];
  violationsUnverified?: true;
  diagnostics?: SalikFeedDiagnostic[];
};

const contexts = new Map<number, { account: string; ctx: BrowserContext }>();
let browser: Browser | undefined;

export async function shutdownSalik() {
  contexts.clear();
  const current = browser;
  browser = undefined;
  await current?.close().catch(() => {});
}

async function isolated(permit: ReadPermit) {
  const prior = contexts.get(permit.companyId);
  if (prior?.account === permit.account) return prior.ctx;
  await prior?.ctx.close();
  if (!browser) {
    browser = await chromium.launch({ headless: true });
    const owner = browser;
    owner.once("disconnected", () => {
      if (browser === owner) {
        browser = undefined;
        contexts.clear();
      }
    });
  }
  const ctx = await browser.newContext({
    locale: "ar-AE",
    timezoneId: "Asia/Dubai",
    serviceWorkers: "block",
  });
  ctx.setDefaultTimeout(7500);
  await ctx.routeWebSocket("**/*", (socket) => socket.close());
  await ctx.route("**/*", async (route) => {
    const req = route.request();
    if (!approved(req.url()) || !["GET", "HEAD", "POST"].includes(req.method())) return route.abort();
    try {
      const response = await route.fetch({ maxRedirects: 0, timeout: 12_000 });
      try {
        const to = response.headers().location;
        if (
          to &&
          response.status() >= 300 &&
          response.status() < 400 &&
          !approved(new URL(to, req.url()).href)
        ) {
          return await route.abort();
        }
        await route.fulfill({ response });
      } finally {
        await response.dispose();
      }
    } catch {
      await route.abort().catch(() => {});
    }
  });
  const state = { account: permit.account, ctx };
  contexts.set(permit.companyId, state);
  ctx.once("close", () => {
    if (contexts.get(permit.companyId) === state) contexts.delete(permit.companyId);
  });
  return ctx;
}

const LOGIN_ATTEMPTS = 3;

async function authenticate(page: Page, p: ReadPermit) {
  let last: unknown;
  for (let attempt = 0; attempt < LOGIN_ATTEMPTS; attempt++) {
    try {
      await page.goto(portal + dom.paths.dashboard, {
        waitUntil: "domcontentloaded",
        timeout: 18_000,
      });
      await page
        .locator(dom.auth.password)
        .or(page.locator(dom.auth.accountInfo))
        .first()
        .waitFor({ state: "visible" });
      if (new URL(page.url()).origin === login) {
        await loginIfNeeded(page, p.username, p.password);
      }
      await readAccountIdentity(page, p.account);
      return;
    } catch (err) {
      last = err;
      if (err instanceof Error && err.message === "STAFF_NEEDED") throw err;
    }
  }
  if (last instanceof Error && last.message === "STAFF_NEEDED") throw last;
  throw Error("AUTH_FAILED");
}

function diag(
  partial: Omit<SalikFeedDiagnostic, "errorCode"> & { errorCode?: string },
  err?: unknown,
): SalikFeedDiagnostic {
  return {
    feed: partial.feed,
    stage: partial.stage,
    errorCode: partial.errorCode ?? mapSalikErrorCode(err),
    ...(partial.durationMs !== undefined ? { durationMs: partial.durationMs } : {}),
    ...(partial.matchedRowCount !== undefined ? { matchedRowCount: partial.matchedRowCount } : {}),
    ...(partial.extractedRowCount !== undefined ? { extractedRowCount: partial.extractedRowCount } : {}),
    ...(partial.paginationCount !== undefined ? { paginationCount: partial.paginationCount } : {}),
    ...(partial.exportReceived !== undefined ? { exportReceived: partial.exportReceived } : {}),
    ...(partial.exportDecoded !== undefined ? { exportDecoded: partial.exportDecoded } : {}),
    ...(partial.validationResult !== undefined ? { validationResult: partial.validationResult } : {}),
  };
}

export async function readSalik(p: ReadPermit, signal: AbortSignal): Promise<Observation> {
  const ctx = await isolated(p);
  const page = await ctx.newPage();
  const stop = () => void ctx.close().catch(() => {});
  const timer = setTimeout(stop, 165_000);
  signal.addEventListener("abort", stop, { once: true });
  const diagnostics: SalikFeedDiagnostic[] = [];
  try {
    if (signal.aborted) throw Error("ABORTED");
    await authenticate(page, p);
    const result: Observation = { tripRangeDays: p.tripRangeDays, diagnostics };
    const range = p.tripRangeDays;

    const balanceStart = Date.now();
    try {
      result.balance = await readBalanceFils(page);
      diagnostics.push(
        diag({
          feed: "balance",
          stage: "extract",
          errorCode: "OK",
          durationMs: Date.now() - balanceStart,
        }),
      );
    } catch (err) {
      diagnostics.push(
        diag({ feed: "balance", stage: "extract", durationMs: Date.now() - balanceStart }, err),
      );
    }

    const jobs = [
      { key: "trips" as const, run: () => extractTollTrips(page, p.account, range) },
      { key: "pending" as const, run: () => extractPendingTolls(page, p.account) },
      { key: "parking" as const, run: () => extractParking(page, p.account, range) },
      { key: "violations" as const, run: () => extractViolations(page, p.account) },
    ];

    for (const job of jobs) {
      if (signal.aborted || page.isClosed()) throw Error("ABORTED");
      const started = Date.now();
      try {
        const payload = await job.run();
        if (job.key === "trips") {
          const trips = payload as { count: number; file: string };
          result.count = trips.count;
          result.file = trips.file;
          diagnostics.push(
            diag({
              feed: "trips",
              stage: "extract",
              errorCode: "OK",
              durationMs: Date.now() - started,
              matchedRowCount: trips.count,
              exportReceived: true,
            }),
          );
        } else if (job.key === "violations") {
          const v = payload as Awaited<ReturnType<typeof extractViolations>>;
          if (v.status === "unverified") {
            result.violationsUnverified = true;
            diagnostics.push(
              diag({
                feed: "violations",
                stage: "extract",
                errorCode: v.reason ?? "UNVERIFIED_LAYOUT",
                durationMs: Date.now() - started,
                extractedRowCount: 0,
                validationResult: "skipped",
              }),
            );
          } else if (v.status === "empty") {
            result.violations = [];
            diagnostics.push(
              diag({
                feed: "violations",
                stage: "extract",
                errorCode: "EMPTY_VERIFIED",
                durationMs: Date.now() - started,
                extractedRowCount: 0,
                validationResult: "ok",
              }),
            );
          } else {
            result.violations = v.rows;
            diagnostics.push(
              diag({
                feed: "violations",
                stage: "extract",
                errorCode: "OK",
                durationMs: Date.now() - started,
                extractedRowCount: v.rows.length,
                validationResult: "ok",
              }),
            );
          }
        } else {
          const rows = payload as RecordRow[];
          result[job.key] = rows;
          diagnostics.push(
            diag({
              feed: job.key,
              stage: "extract",
              errorCode: "OK",
              durationMs: Date.now() - started,
              extractedRowCount: rows.length,
              validationResult: "ok",
            }),
          );
        }
        await readAccountIdentity(page, p.account);
      } catch (err) {
        diagnostics.push(
          diag({ feed: job.key, stage: "extract", durationMs: Date.now() - started }, err),
        );
        await readAccountIdentity(page, p.account).catch(() => {
          throw Error("BATCH_INVALIDATED");
        });
        if (job.key === "trips") {
          delete result.file;
          delete result.count;
        } else if (job.key === "violations") {
          delete result.violations;
          result.violationsUnverified = true;
        } else {
          delete result[job.key];
        }
      }
    }
    return result;
  } catch (err) {
    if (err instanceof Error && err.message === "BATCH_INVALIDATED") throw Error("SALIK_READ_FAILED");
    stop();
    throw Error("SALIK_READ_FAILED");
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
    await page.close().catch(() => {});
  }
}