// This module is shared by the staff projection and importer. All money is integer fils.
export const sources = ["trips", "pending", "parking", "violations"] as const;
export type Source = typeof sources[number];
export type RecordRow = {
  ref: string; plate: string; at: string; place: string; amount: number;
  due?: number; paid?: number; expires?: string; posted?: string; direction?: string;
  emirate?: string; category?: string; country?: string; tax?: number; net?: number;
  status?: string; duration?: string; service?: string; entryAt?: string; exitAt?: string;
  cardNumber?: string;
};
export type Feed = { rows: RecordRow[]; checked: string; warning?: string };
export type Snapshot = {
  balance?: number; balanceAt?: string;
  feeds: Partial<Record<Source, Feed>>;
  /** Dubai calendar day (YYYY-MM-DD) when a 30-day trip reconciliation last succeeded. */
  meta?: {
    tripsReconcileDay?: string;
    /** Sanitized per-feed diagnostics from the latest worker read (no PII). */
    diagnostics?: Array<{
      feed: string;
      stage: string;
      errorCode: string;
      durationMs?: number;
      matchedRowCount?: number;
      extractedRowCount?: number;
      paginationCount?: number;
      exportReceived?: boolean;
      exportDecoded?: boolean;
      validationResult?: string;
    }>;
    /** ISO time when a non-dry, non-failed read last persisted snapshot (optional for legacy rows). */
    lastSuccessAt?: string;
  };
};
export function dubaiDayKey(now = Date.now()) {
  return new Date(now + 14_400_000).toISOString().slice(0, 10);
}
/** Initial backfill uses 30d; first slot each Dubai day reconciles 30d; otherwise 7d refresh. */
export function resolveTripRangeDays(prior: Snapshot): 7 | 30 {
  const trips = prior.feeds.trips;
  if (!trips?.rows?.length) return 30;
  const today = dubaiDayKey();
  if (prior.meta?.tripsReconcileDay !== today) return 30;
  return 7;
}
export function slot(now: number) {
  const hour = Math.floor(now / 3600000);
  return { hour, company: (hour + 4) % 2 === 0 ? "UNIQUE" : "ELITE" };
}

export function validateRows(rows: RecordRow[], expected?: number) {
  if (expected !== undefined && rows.length !== expected) throw Error("COUNT_MISMATCH");
  const refs = new Set<string>();
  for (const row of rows) {
    if (!row.ref.trim() || refs.has(row.ref)) throw Error("DUPLICATE_REFERENCE");
    refs.add(row.ref);
    if (!row.plate.trim() || !row.at.trim() || !Number.isSafeInteger(row.amount) || row.amount < 0 ||
        (row.due !== undefined && (!Number.isSafeInteger(row.due) || row.due < 0)) ||
        (row.paid !== undefined && (!Number.isSafeInteger(row.paid) || row.paid < 0))) {
      throw Error("INVALID_ROW");
    }
    if (row.due !== undefined && row.paid !== undefined && row.paid + row.due !== row.amount) {
      throw Error("INVALID_ROW");
    }
    if (row.paid !== undefined && row.paid > row.amount) throw Error("INVALID_ROW");
  }
}

export function mergeRead(old: Snapshot, fresh: Snapshot) {
  const merged: Snapshot = { ...old, ...fresh, feeds: { ...old.feeds, ...fresh.feeds } };
  if (old.meta || fresh.meta) merged.meta = { ...old.meta, ...fresh.meta };
  // The portal list may change after the download. Never replace a complete
  // report with a partial one or imply that disappeared pending items are paid.
  for (const source of sources) {
    const current=fresh.feeds[source];
    if (!current) continue;
    validateRows(current.rows);
    const previous=old.feeds[source];
    if (previous && current.warning) {
      merged.feeds[source]={...previous,warning:current.warning};
    }
  }
  return merged;
}
