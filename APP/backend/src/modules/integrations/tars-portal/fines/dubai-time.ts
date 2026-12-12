/** UAE (Asia/Dubai) is UTC+4 year-round — no DST adjustments. */
const DUBAI_OFFSET_MS = 4 * 60 * 60 * 1000;

/**
 * Format a UTC instant as the Dubai-local wall clock the portal expects in
 * query/form date-time values, with the fixed +04:00 offset made explicit
 * (Asia/Dubai has no DST). Example: 2026-12-10T10:00:00.000Z ->
 * "2026-12-10T14:00:00+04:00".
 */
export function utcToDubaiPortalParam(instant: Date | string): string {
  const date = typeof instant === "string" ? new Date(instant) : instant;
  if (Number.isNaN(date.getTime())) {
    throw new Error(`invalid instant for Dubai conversion: ${String(instant)}`);
  }
  const dubaiWallClock = new Date(date.getTime() + DUBAI_OFFSET_MS);
  const p = (n: number) => String(n).padStart(2, "0");
  return (
    `${dubaiWallClock.getUTCFullYear()}-${p(dubaiWallClock.getUTCMonth() + 1)}-${p(dubaiWallClock.getUTCDate())}` +
    `T${p(dubaiWallClock.getUTCHours())}:${p(dubaiWallClock.getUTCMinutes())}:${p(dubaiWallClock.getUTCSeconds())}+04:00`
  );
}

export function dubaiLocalPartsToUtc(parts: {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second?: number;
}): Date {
  const second = parts.second ?? 0;
  const asUtcWallClock = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, second);
  return new Date(asUtcWallClock - DUBAI_OFFSET_MS);
}