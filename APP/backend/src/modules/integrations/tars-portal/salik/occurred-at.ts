import { dubaiLocalPartsToUtc } from "src/modules/integrations/tars-portal/fines/dubai-time";
import { parsePortalDeadline } from "src/modules/integrations/tars-portal/salik/deadlines";
import { normalize } from "src/tars-worker/salik/parse";

const MONTHS = "يناير فبراير مارس أبريل مايو يونيو يوليو أغسطس سبتمبر أكتوبر نوفمبر ديسمبر".split(
  " ",
);

/** Parse a Salik portal timestamp as Asia/Dubai and return UTC. */
export function parseSalikOccurredAt(raw: string | null | undefined): Date | null {
  if (!raw?.trim()) return null;
  const text = raw.trim();
  const iso = Date.parse(text);
  if (Number.isFinite(iso) && /T\d{2}:\d{2}/.test(text)) {
    return new Date(iso);
  }
  const deadline = parsePortalDeadline(text);
  if (deadline != null) return new Date(deadline);

  const dateOnly = normalize(text).match(/^(\d{1,2})\s+([^\s\d]+)\s+(\d{4})$/);
  if (!dateOnly) return null;
  const day = Number(dateOnly[1]);
  const month = MONTHS.indexOf(dateOnly[2]!);
  const year = Number(dateOnly[3]);
  if (month < 0 || !Number.isFinite(day) || !Number.isFinite(year)) return null;
  return dubaiLocalPartsToUtc({ year, month: month + 1, day, hour: 0, minute: 0, second: 0 });
}
