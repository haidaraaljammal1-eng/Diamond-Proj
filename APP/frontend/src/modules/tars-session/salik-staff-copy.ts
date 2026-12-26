import type { FeedName, SalikFeedAvailability, SalikFeedDiagnostic, SalikSummary } from "./api/salik.api";

const FEEDS: FeedName[] = ["pending", "parking", "trips", "violations"];

export function feedAvailabilityOf(
  summary: SalikSummary,
  feed: FeedName,
): SalikFeedAvailability {
  const snapshot = summary.snapshot.feeds[feed];
  const listed = summary.feedAvailability?.[feed];
  if (!snapshot) {
    if (listed === "available" || listed === "unverified" || listed === "warning") {
      return summary.status.includes("FAILED") ? "failed" : "missing";
    }
    if (listed) return listed;
    return summary.status.includes("FAILED") ? "failed" : "missing";
  }
  if (listed) return listed;
  if (snapshot.warning === "UNVERIFIED") return "unverified";
  if (snapshot.warning === "COUNT_MISMATCH") return "warning";
  return "available";
}

/** Staff-facing partial copy built only from snapshot evidence. */
export function partialSyncEvidence(summary: SalikSummary): {
  balanceUpdated: boolean;
  missingFeeds: FeedName[];
  unverifiedFeeds: FeedName[];
  warningFeeds: FeedName[];
} {
  const missingFeeds: FeedName[] = [];
  const unverifiedFeeds: FeedName[] = [];
  const warningFeeds: FeedName[] = [];
  for (const feed of FEEDS) {
    const state = feedAvailabilityOf(summary, feed);
    if (state === "missing" || state === "failed") missingFeeds.push(feed);
    else if (state === "unverified") unverifiedFeeds.push(feed);
    else if (state === "warning") warningFeeds.push(feed);
  }
  return {
    balanceUpdated: summary.snapshot.balance !== undefined,
    missingFeeds,
    unverifiedFeeds,
    warningFeeds,
  };
}

const STAFF_CODES = new Set([
  "OK",
  "BAD_MONEY",
  "LABELED_TOTAL_UNPARSED",
  "OUTSTANDING_MISMATCH",
  "EXPORT_INVALID",
  "EXPORT_SIZE",
  "UNEXPECTED_DOWNLOAD",
  "INCORRECT_RANGE",
  "COUNT_MISMATCH",
  "UNVERIFIED_LAYOUT",
  "EMPTY_VERIFIED",
  "TABLE_MISSING",
  "TABLE_UNVERIFIED",
  "FILTER_STALE",
  "LOADER_TIMEOUT",
  "VALIDATION_REJECTED",
  "EXTRACTION_FAILED",
  "AUTH_FAILED",
  "ACCOUNT_MISMATCH",
  "STAFF_NEEDED",
]);

export function diagnosticStaffKey(row: SalikFeedDiagnostic): string {
  if (STAFF_CODES.has(row.errorCode)) return `diag.${row.errorCode}`;
  return "diag.EXTRACTION_FAILED";
}

export function visibleDiagnostics(summary: SalikSummary): SalikFeedDiagnostic[] {
  return (summary.snapshot.meta?.diagnostics ?? []).filter(
    (row) => row.errorCode && row.errorCode !== "OK",
  );
}

/** Staff-facing sync badge — never upgrades partial evidence to full OK. */
export function staffSyncStatus(summary: SalikSummary): SalikSummary["status"] {
  if (summary.status === "READING") return "READING";
  if (summary.status.startsWith("DRY_")) return summary.status;
  const evidence = partialSyncEvidence(summary);
  const incomplete =
    !evidence.balanceUpdated ||
    evidence.missingFeeds.length > 0 ||
    evidence.unverifiedFeeds.length > 0 ||
    evidence.warningFeeds.length > 0;
  if (incomplete && summary.status === "OK") return "PARTIAL";
  return summary.status;
}

/** i18n key for partial-sync banner — never implies retained rows when snapshot has none. */
export function partialBannerMessageKey(
  summary: SalikSummary,
): "partialBalanceOnly" | "partialRetained" | "partialSomeOnly" {
  const evidence = partialSyncEvidence(summary);
  const hasVisibleRows = FEEDS.some((feed) => (summary.snapshot.feeds[feed]?.rows?.length ?? 0) > 0);
  if (
    evidence.balanceUpdated &&
    evidence.missingFeeds.length > 0 &&
    !hasVisibleRows
  ) {
    return "partialBalanceOnly";
  }
  if (
    hasVisibleRows &&
    (evidence.missingFeeds.length > 0 ||
      evidence.unverifiedFeeds.length > 0 ||
      evidence.warningFeeds.length > 0)
  ) {
    return "partialRetained";
  }
  return "partialSomeOnly";
}