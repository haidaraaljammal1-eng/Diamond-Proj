import { sources, type Snapshot } from "./read-model";

export type FeedAvailabilityState = "available" | "missing" | "unverified" | "warning" | "failed";

/** Staff list projection for feed tabs — mirrors worker verification semantics. */
export function feedAvailabilityFrom(snapshot: Snapshot, status: string) {
  const out: Record<string, FeedAvailabilityState> = {};
  for (const name of sources) {
    const feed = snapshot.feeds[name];
    if (!feed) {
      out[name] = status.includes("FAILED") ? "failed" : "missing";
      continue;
    }
    if (feed.warning === "UNVERIFIED") out[name] = "unverified";
    else if (feed.warning === "COUNT_MISMATCH") out[name] = "warning";
    else out[name] = "available";
  }
  return out;
}

function verifiedFeedTimestamp(feed: NonNullable<Snapshot["feeds"][typeof sources[number]]>): number | null {
  if (feed.warning === "UNVERIFIED" || feed.warning === "COUNT_MISMATCH") return null;
  const parsed = Date.parse(feed.checked);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Last successful persist instant from snapshot evidence (not row.updatedAt). */
export function lastSuccessAtFromSnapshot(snapshot: Snapshot): string | null {
  const explicit = snapshot.meta?.lastSuccessAt;
  if (explicit && Number.isFinite(Date.parse(explicit))) return explicit;

  const times: number[] = [];
  if (snapshot.balanceAt) {
    const parsed = Date.parse(snapshot.balanceAt);
    if (Number.isFinite(parsed)) times.push(parsed);
  }
  for (const name of sources) {
    const feed = snapshot.feeds[name];
    if (!feed) continue;
    const ts = verifiedFeedTimestamp(feed);
    if (ts !== null) times.push(ts);
  }
  if (!times.length) return null;
  return new Date(Math.max(...times)).toISOString();
}