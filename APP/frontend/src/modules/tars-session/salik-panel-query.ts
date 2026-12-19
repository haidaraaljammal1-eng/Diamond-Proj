import type { FeedName, SalikRecord, SalikSummary } from "./api/salik.api";

export const PAGE_SIZES = [5, 10, 20, 50] as const;
export type PageSize = (typeof PAGE_SIZES)[number];
export type SortKey = "when" | "amount" | "due" | "plate" | "ref";
export type SortDir = "asc" | "desc";
export type PayFilter = "all" | "paid" | "unpaid" | "outstanding";

export const COLUMN_KEYS = [
  "plate",
  "when",
  "place",
  "amount",
  "paid",
  "due",
  "detail",
  "duration",
  "service",
  "entry",
  "exit",
  "card",
  "ref",
] as const;
export type ColumnKey = (typeof COLUMN_KEYS)[number];

export const DEFAULT_COLUMNS: Record<FeedName, ColumnKey[]> = {
  pending: ["plate", "when", "place", "due", "detail"],
  parking: ["plate", "when", "place", "amount", "paid", "due"],
  trips: ["plate", "when", "place", "amount"],
  violations: ["plate", "when", "place", "amount", "detail"],
};

export type FeedSnapshot = NonNullable<SalikSummary["snapshot"]["feeds"][FeedName]>;

export function outstandingOf(row: SalikRecord) {
  return row.due ?? row.amount;
}

export function dubaiDay(value: string) {
  if (!/^\d{4}-\d\d-\d\dT/.test(value) || !Number.isFinite(Date.parse(value))) {
    return value.slice(0, 10);
  }
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dubai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(value));
}

export function feedIsVerified(feed: FeedSnapshot | undefined) {
  if (!feed) return false;
  if (feed.warning === "UNVERIFIED") return false;
  if (feed.warning === "COUNT_MISMATCH") return false;
  return true;
}

export function matchesSearch(row: SalikRecord, query: string) {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [row.plate, row.ref, row.place, row.emirate, row.direction]
    .filter(Boolean)
    .some((value) => String(value).toLowerCase().includes(needle));
}

export function matchesPay(row: SalikRecord, pay: PayFilter) {
  const due = outstandingOf(row);
  if (pay === "all") return true;
  if (pay === "paid") return due === 0;
  if (pay === "unpaid" || pay === "outstanding") return due > 0;
  return true;
}

export function matchesVehicle(row: SalikRecord, vehicle: string) {
  if (!vehicle) return true;
  return row.plate === vehicle;
}

export function matchesRange(row: SalikRecord, from: string, to: string) {
  if (!from && !to) return true;
  const day = dubaiDay(row.at);
  if (from && day < from) return false;
  if (to && day > to) return false;
  return true;
}

export function filterRows(
  rows: SalikRecord[],
  query: {
    search: string;
    pay: PayFilter;
    vehicle: string;
    from: string;
    to: string;
  },
) {
  return rows.filter(
    (row) =>
      matchesSearch(row, query.search) &&
      matchesPay(row, query.pay) &&
      matchesVehicle(row, query.vehicle) &&
      matchesRange(row, query.from, query.to),
  );
}

function sortValue(row: SalikRecord, key: SortKey) {
  if (key === "when") return Date.parse(row.at) || 0;
  if (key === "amount") return row.amount;
  if (key === "due") return outstandingOf(row);
  if (key === "plate") return row.plate;
  return row.ref;
}

export function sortRows(rows: SalikRecord[], key: SortKey, dir: SortDir) {
  const copy = [...rows];
  copy.sort((a, b) => {
    const left = sortValue(a, key);
    const right = sortValue(b, key);
    const cmp = left < right ? -1 : left > right ? 1 : 0;
    return dir === "asc" ? cmp : -cmp;
  });
  return copy;
}

export function pageCount(total: number, size: PageSize) {
  return Math.max(1, Math.ceil(total / size));
}

export function pageSlice<T>(rows: T[], page: number, size: PageSize) {
  const pages = pageCount(rows.length, size);
  const index = Math.min(Math.max(page, 0), pages - 1);
  const start = index * size;
  return {
    index,
    pages,
    start,
    end: Math.min(start + size, rows.length),
    rows: rows.slice(start, start + size),
  };
}

export function sumOutstanding(rows: SalikRecord[]) {
  return rows.reduce((total, row) => total + outstandingOf(row), 0);
}

export function uniquePlates(rows: SalikRecord[]) {
  return [...new Set(rows.map((row) => row.plate))].sort();
}

export function isPageSize(value: number): value is PageSize {
  return (PAGE_SIZES as readonly number[]).includes(value);
}
