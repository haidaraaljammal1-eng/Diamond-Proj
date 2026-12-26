import type { Feed, Snapshot, Source } from "./read-model";

export const FINANCIAL_FEEDS = ["trips", "pending", "parking"] as const;
export type FinancialFeed = (typeof FINANCIAL_FEEDS)[number];

export const FEED_STALE_MS = 3 * 60 * 60 * 1000;

export type FeedGateDecision =
  | { ingest: true; feed: FinancialFeed; rows: Feed["rows"]; checkedAt: Date }
  | { ingest: false; feed: Source | FinancialFeed; reason: string };

export function salikMonitorAuthoritative(): boolean {
  return (
    process.env.SALIK_READ_ENABLED === "true" ||
    process.env.SALIK_FINANCIAL_INGEST_ENABLED === "true"
  );
}

export function salikFinancialIngestEnabled(): boolean {
  return process.env.SALIK_FINANCIAL_INGEST_ENABLED === "true";
}

export function salikFinancialAttachEnabled(): boolean {
  return (
    salikFinancialIngestEnabled() && process.env.SALIK_FINANCIAL_ATTACH_ENABLED === "true"
  );
}

/**
 * Evaluate one finish payload per feed. PARTIAL reads may ingest independently
 * verified feeds. Retained merged snapshot rows are never treated as fresh.
 */
export function evaluateFreshFeeds(input: {
  fresh: Snapshot;
  dryRun: boolean;
  failed: boolean;
  accountMatched: boolean;
  companyMatched: boolean;
  now?: Date;
}): { rejectBatch: string | null; decisions: FeedGateDecision[] } {
  if (!input.accountMatched) {
    return { rejectBatch: "ACCOUNT_MISMATCH", decisions: [] };
  }
  if (!input.companyMatched) {
    return { rejectBatch: "COMPANY_MISMATCH", decisions: [] };
  }
  if (input.dryRun) {
    return { rejectBatch: "DRY_RUN", decisions: [] };
  }
  if (input.failed) {
    return { rejectBatch: "FAILED", decisions: [] };
  }

  const now = input.now ?? new Date();
  const decisions: FeedGateDecision[] = [];
  for (const feed of FINANCIAL_FEEDS) {
    const current = input.fresh.feeds[feed];
    if (!current) {
      decisions.push({ ingest: false, feed, reason: "MISSING" });
      continue;
    }
    if (current.warning === "UNVERIFIED") {
      decisions.push({ ingest: false, feed, reason: "UNVERIFIED" });
      continue;
    }
    if (current.warning === "COUNT_MISMATCH") {
      decisions.push({ ingest: false, feed, reason: "COUNT_MISMATCH" });
      continue;
    }
    if (current.warning) {
      decisions.push({ ingest: false, feed, reason: current.warning });
      continue;
    }
    const checkedAt = new Date(current.checked);
    if (!Number.isFinite(checkedAt.getTime()) || now.getTime() - checkedAt.getTime() > FEED_STALE_MS) {
      decisions.push({ ingest: false, feed, reason: "STALE" });
      continue;
    }
    decisions.push({ ingest: true, feed, rows: current.rows, checkedAt });
  }
  decisions.push({ ingest: false, feed: "violations", reason: "UNVERIFIED" });
  return { rejectBatch: null, decisions };
}
