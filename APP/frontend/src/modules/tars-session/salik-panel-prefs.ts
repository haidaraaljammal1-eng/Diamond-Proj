import type { FeedName } from "./api/salik.api";
import {
  DEFAULT_COLUMNS,
  isPageSize,
  type ColumnKey,
  type PageSize,
  type SortDir,
  type SortKey,
} from "./salik-panel-query";

const KEY = "diamond.salik.presentation.v1";

export type SalikDensity = "compact" | "comfortable";

export type SalikPresentationPrefs = {
  pageSize: PageSize;
  sortKey: SortKey;
  sortDir: SortDir;
  density: SalikDensity;
  columns: Record<FeedName, ColumnKey[]>;
};

export const DEFAULT_PREFS: SalikPresentationPrefs = {
  pageSize: 10,
  sortKey: "when",
  sortDir: "desc",
  density: "compact",
  columns: { ...DEFAULT_COLUMNS },
};

function sanitizeColumns(feed: FeedName, value: unknown): ColumnKey[] {
  if (!Array.isArray(value)) return [...DEFAULT_COLUMNS[feed]];
  const allowed = new Set(DEFAULT_COLUMNS[feed].concat(["ref", "amount", "paid", "duration", "service", "entry", "exit", "card", "detail", "place", "when"]));
  const next = value.filter((item): item is ColumnKey => typeof item === "string" && allowed.has(item as ColumnKey));
  if (!next.includes("plate")) next.unshift("plate");
  return next.length ? next : [...DEFAULT_COLUMNS[feed]];
}

export function readSalikPrefs(): SalikPresentationPrefs {
  if (typeof window === "undefined") return DEFAULT_PREFS;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<SalikPresentationPrefs>;
    return {
      pageSize: isPageSize(Number(parsed.pageSize)) ? (Number(parsed.pageSize) as PageSize) : 10,
      sortKey: parsed.sortKey ?? DEFAULT_PREFS.sortKey,
      sortDir: parsed.sortDir === "asc" ? "asc" : "desc",
      density: parsed.density === "comfortable" ? "comfortable" : "compact",
      columns: {
        pending: sanitizeColumns("pending", parsed.columns?.pending),
        parking: sanitizeColumns("parking", parsed.columns?.parking),
        trips: sanitizeColumns("trips", parsed.columns?.trips),
        violations: sanitizeColumns("violations", parsed.columns?.violations),
      },
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function writeSalikPrefs(prefs: SalikPresentationPrefs) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(KEY, JSON.stringify(prefs));
}
