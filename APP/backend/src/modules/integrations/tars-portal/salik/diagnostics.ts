import { z } from "zod";

/** Allowlisted feeds and stages — never persist PII or raw portal text. */
export const salikDiagnosticFeed = z.enum([
  "balance",
  "trips",
  "pending",
  "parking",
  "violations",
]);
export const salikDiagnosticStage = z.enum(["extract", "decode", "validate", "merge"]);

const allowlistedCodes = new Set([
  "OK",
  "ABORTED",
  "AUTH_FAILED",
  "STAFF_NEEDED",
  "ACCOUNT_MISMATCH",
  "BATCH_INVALIDATED",
  "BAD_MONEY",
  "LABELED_TOTAL_UNPARSED",
  "OUTSTANDING_MISMATCH",
  "INCOMPLETE",
  "CARD_LAYOUT",
  "CHECK_TABLE",
  "COLUMN_UNKNOWN",
  "INCOMPLETE_CARD",
  "INCOMPLETE_PARKING_AMOUNTS",
  "NO_REFERENCE",
  "NO_COUNT",
  "EXPORT_SIZE",
  "EXPORT_INVALID",
  "UNEXPECTED_DOWNLOAD",
  "INCORRECT_RANGE",
  "WRONG_COMPANY",
  "COUNT_MISMATCH",
  "FILTER_STALE",
  "TABLE_MISSING",
  "TABLE_UNVERIFIED",
  "LOADER_TIMEOUT",
  "VERIFY_PAGES",
  "EXTRACTION_FAILED",
  "VALIDATION_REJECTED",
  "UNVERIFIED_LAYOUT",
  "EMPTY_VERIFIED",
  "SALIK_READ_FAILED",
  "INCORRECT_RANGE",
  "INVALID_ROW",
  "FILTER_STALE",
  "TABLE_MISSING",
  "TABLE_UNVERIFIED",
  "LOADER_TIMEOUT",
]);

export const salikFeedDiagnostic = z
  .object({
    feed: salikDiagnosticFeed,
    stage: salikDiagnosticStage,
    errorCode: z.string().max(64),
    durationMs: z.number().int().nonnegative().max(600_000).optional(),
    matchedRowCount: z.number().int().nonnegative().max(10_000).optional(),
    extractedRowCount: z.number().int().nonnegative().max(10_000).optional(),
    paginationCount: z.number().int().nonnegative().max(10_000).optional(),
    exportReceived: z.boolean().optional(),
    exportDecoded: z.boolean().optional(),
    validationResult: z.enum(["ok", "mismatch", "rejected", "skipped"]).optional(),
  })
  .strict();

export type SalikFeedDiagnostic = z.infer<typeof salikFeedDiagnostic>;

export function mapSalikErrorCode(err: unknown): string {
  if (err instanceof Error) {
    const code = err.message.trim();
    if (allowlistedCodes.has(code)) return code;
  }
  return "EXTRACTION_FAILED";
}

export function sanitizeDiagnostics(raw: unknown): SalikFeedDiagnostic[] {
  if (!Array.isArray(raw)) return [];
  const out: SalikFeedDiagnostic[] = [];
  for (const row of raw) {
    const parsed = salikFeedDiagnostic.safeParse(row);
    if (!parsed.success || !allowlistedCodes.has(parsed.data.errorCode)) continue;
    out.push(parsed.data);
  }
  return out.slice(0, 24);
}