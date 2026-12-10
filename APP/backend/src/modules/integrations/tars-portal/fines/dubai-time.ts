/** UAE (Asia/Dubai) is UTC+4 year-round — no DST adjustments. */
const DUBAI_OFFSET_MS = 4 * 60 * 60 * 1000;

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