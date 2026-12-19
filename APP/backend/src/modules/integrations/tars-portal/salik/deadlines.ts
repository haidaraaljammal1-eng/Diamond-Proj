import { normalize } from "src/tars-worker/salik/parse";
import type { RecordRow } from "./read-model";

const MONTHS = "يناير فبراير مارس أبريل مايو يونيو يوليو أغسطس سبتمبر أكتوبر نوفمبر ديسمبر".split(
  " ",
);

/** Portal recharge deadline text → epoch ms (Asia/Dubai). */
export function parsePortalDeadline(text: string): number | null {
  const s = normalize(text);
  const m = s.match(
    /(\d{1,2})\s+([^\s\d]+)\s+(\d{4})\s+(\d{1,2}):(\d{2}):(\d{2})\s*([صم])/,
  );
  if (!m) return null;
  const day = Number(m[1]);
  const month = MONTHS.indexOf(m[2]!);
  const year = Number(m[3]);
  if (month < 0 || !Number.isFinite(day) || !Number.isFinite(year)) return null;
  let hour = Number(m[4]) % 12;
  if (m[7] === "م") hour += 12;
  const minute = Number(m[5]);
  const second = Number(m[6]);
  // Dubai local → UTC
  return Date.UTC(year, month, day, hour - 4, minute, second);
}

export type DeadlineThreshold = "48h" | "24h";

export function pendingDeadlineThreshold(
  expiresMs: number,
  nowMs: number,
): DeadlineThreshold | null {
  const remaining = expiresMs - nowMs;
  if (remaining <= 0) return null;
  const h48 = 48 * 3_600_000;
  const h24 = 24 * 3_600_000;
  if (remaining <= h24) return "24h";
  if (remaining <= h48) return "48h";
  return null;
}

export function deadlineNoticeRef(threshold: DeadlineThreshold, ref: string) {
  return `deadline:${threshold}:${ref}`;
}

export function collectDeadlineNotices(rows: RecordRow[], nowMs: number) {
  const out: { threshold: DeadlineThreshold; ref: string }[] = [];
  for (const row of rows) {
    if (!row.expires || !(row.due ?? row.amount)) continue;
    const expiresMs = parsePortalDeadline(row.expires);
    if (expiresMs === null) continue;
    const threshold = pendingDeadlineThreshold(expiresMs, nowMs);
    if (!threshold) continue;
    out.push({ threshold, ref: row.ref });
  }
  return out;
}