import { dubaiLocalPartsToUtc } from "src/modules/integrations/tars-portal/fines/dubai-time";
import { parsePortalDeadline } from "src/modules/integrations/tars-portal/salik/deadlines";
import { normalize } from "src/tars-worker/salik/parse";

const MONTHS = "يناير فبراير مارس أبريل مايو يونيو يوليو أغسطس سبتمبر أكتوبر نوفمبر ديسمبر".split(
  " ",
);

export type SalikOccurrencePrecision = "TIMESTAMP" | "DATE_ONLY";

export type SalikOccurrence = {
  occurredAt: Date;
  precision: SalikOccurrencePrecision;
  periodStart: Date;
  periodEnd: Date;
};

function dateOnlyParts(text: string): { year: number; month: number; day: number } | null {
  const dateOnly = normalize(text).match(/^(\d{1,2})\s+([^\s\d]+)\s+(\d{4})$/);
  if (!dateOnly) return null;
  const day = Number(dateOnly[1]);
  const month = MONTHS.indexOf(dateOnly[2]!);
  const year = Number(dateOnly[3]);
  if (month < 0 || !Number.isFinite(day) || !Number.isFinite(year)) return null;
  return { year, month: month + 1, day };
}

/** Parse a Salik portal timestamp as Asia/Dubai and return UTC. */
export function parseSalikOccurredAt(raw: string | null | undefined): Date | null {
  return parseSalikOccurrence(raw)?.occurredAt ?? null;
}

/**
 * Date-only parking is a Dubai calendar day, not midnight custody evidence.
 * periodEnd is exclusive.
 */
export function parseSalikOccurrence(raw: string | null | undefined): SalikOccurrence | null {
  if (!raw?.trim()) return null;
  const text = raw.trim();
  const iso = Date.parse(text);
  if (Number.isFinite(iso) && /T\d{2}:\d{2}/.test(text)) {
    const occurredAt = new Date(iso);
    return { occurredAt, precision: "TIMESTAMP", periodStart: occurredAt, periodEnd: occurredAt };
  }
  const deadline = parsePortalDeadline(text);
  if (deadline != null) {
    const occurredAt = new Date(deadline);
    return { occurredAt, precision: "TIMESTAMP", periodStart: occurredAt, periodEnd: occurredAt };
  }

  const parts = dateOnlyParts(text);
  if (!parts) return null;
  const periodStart = dubaiLocalPartsToUtc({ ...parts, hour: 0, minute: 0, second: 0 });
  const next = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + 1));
  const periodEnd = dubaiLocalPartsToUtc({
    year: next.getUTCFullYear(),
    month: next.getUTCMonth() + 1,
    day: next.getUTCDate(),
    hour: 0,
    minute: 0,
    second: 0,
  });
  return { occurredAt: periodStart, precision: "DATE_ONLY", periodStart, periodEnd };
}
