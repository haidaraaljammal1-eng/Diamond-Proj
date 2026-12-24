const AR_MONTHS: Record<string, number> = {
  يناير: 1,
  فبراير: 2,
  مارس: 3,
  أبريل: 4,
  مايو: 5,
  يونيو: 6,
  يوليو: 7,
  أغسطس: 8,
  سبتمبر: 9,
  أكتوبر: 10,
  نوفمبر: 11,
  ديسمبر: 12,
};

const EN_MONTHS: Record<string, number> = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

/** Align with worker `normalize` for portal date strings (digits + whitespace). */
export function normalizePortalDateText(text: string) {
  return text
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 1632))
    .replace(/[\u200e\u200f\u061c]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function dubaiOffsetMinutes(atUtcMs: number) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Dubai",
    timeZoneName: "shortOffset",
    hour: "2-digit",
  }).formatToParts(new Date(atUtcMs));
  const off = parts.find((p) => p.type === "timeZoneName")?.value ?? "GMT+4";
  const match = off.match(/([+-])(\d+)(?::(\d+))?/);
  if (!match) return 4 * 60;
  const sign = match[1] === "-" ? -1 : 1;
  const hours = Number(match[2]);
  const mins = Number(match[3] ?? 0);
  return sign * (hours * 60 + mins);
}

function dubaiWallToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
) {
  const guess = Date.UTC(year, month - 1, day, hour, minute, second);
  const offset = dubaiOffsetMinutes(guess);
  return guess - offset * 60_000;
}

function parseClock(text: string): { hour: number; minute: number; second: number } | null {
  const m = text.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(ص|م|AM|PM|am|pm)?$/);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2]);
  const second = Number(m[3] ?? 0);
  const meridiem = m[4]?.toLowerCase();
  if (meridiem === "م" || meridiem === "pm") {
    if (hour < 12) hour += 12;
  } else if (meridiem === "ص" || meridiem === "am") {
    if (hour === 12) hour = 0;
  }
  if (hour > 23 || minute > 59 || second > 59) return null;
  return { hour, minute, second };
}

function parseArabicDateChunk(chunk: string): { year: number; month: number; day: number } | null {
  const m = chunk.match(/^(\d{1,2})\s+([^\d]+?)\s+(\d{4})$/);
  if (!m) return null;
  const day = Number(m[1]);
  const monthName = m[2]!.trim();
  const year = Number(m[3]);
  const month = AR_MONTHS[monthName] ?? EN_MONTHS[monthName.toLowerCase()];
  if (!month || day < 1 || day > 31) return null;
  return { year, month, day };
}

/**
 * Parse Salik portal date/time strings retained in snapshots (Arabic or ISO).
 * Returns UTC epoch ms, or null when the value cannot be interpreted.
 */
export function parseSalikPortalInstant(value: string): number | null {
  const raw = normalizePortalDateText(value);
  if (!raw) return null;

  if (/^\d{4}-\d\d-\d\dT/.test(raw) && Number.isFinite(Date.parse(raw))) {
    return Date.parse(raw);
  }

  if (/^\d{4}-\d\d-\d\d$/.test(raw)) {
    const [y, m, d] = raw.split("-").map(Number);
    return dubaiWallToUtcMs(y!, m!, d!, 12, 0, 0);
  }

  const arabic = raw.match(
    /^(\d{1,2}\s+[^\d]+?\s+\d{4})(?:\s+(\d{1,2}:\d{2}(?::\d{2})?\s*(?:ص|م|AM|PM|am|pm)?))?$/,
  );
  if (arabic) {
    const datePart = parseArabicDateChunk(arabic[1]!);
    if (!datePart) return null;
    const clock = arabic[2] ? parseClock(normalizePortalDateText(arabic[2])) : { hour: 12, minute: 0, second: 0 };
    if (!clock) return null;
    return dubaiWallToUtcMs(
      datePart.year,
      datePart.month,
      datePart.day,
      clock.hour,
      clock.minute,
      clock.second,
    );
  }

  const en = raw.match(
    /^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})(?:\s+(\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM|am|pm)?))?$/,
  );
  if (en) {
    const month = EN_MONTHS[en[2]!.toLowerCase()];
    if (!month) return null;
    const day = Number(en[1]);
    const year = Number(en[3]);
    const clock = en[4] ? parseClock(en[4]) : { hour: 12, minute: 0, second: 0 };
    if (!clock) return null;
    return dubaiWallToUtcMs(year, month, day, clock.hour, clock.minute, clock.second);
  }

  const fallback = Date.parse(raw);
  return Number.isFinite(fallback) ? fallback : null;
}

export function salikPortalDeadlineSoon(
  expires: string | undefined,
  nowMs: number,
  windowMs = 48 * 3_600_000,
) {
  if (!expires) return false;
  const instant = parseSalikPortalInstant(expires);
  if (instant == null) return false;
  return instant - nowMs <= windowMs && instant > nowMs;
}