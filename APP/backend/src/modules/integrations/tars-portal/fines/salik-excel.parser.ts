import ExcelJS from "exceljs";
import { dubaiLocalPartsToUtc } from "src/modules/integrations/tars-portal/fines/dubai-time";
import { aedNumberToFilsExact, parseAedDecimalToFils } from "src/modules/money/fils";

export interface ParsedSalikTripRow {
  plate: string;
  occurredAt: Date;
  gate: string;
  direction: string;
  amountAed: number;
}

export interface SalikExcelParseRejected {
  row: number;
  reason: string;
}

export interface SalikExcelParseResult {
  rows: ParsedSalikTripRow[];
  rejected: SalikExcelParseRejected[];
}

const TIME_HEADERS = ["time", "date time", "datetime", "trip time", "transaction time", "الوقت"];
const DATE_HEADERS = ["date", "trip date", "التاريخ"];
const PLATE_HEADERS = ["plate", "plate number", "vehicle", "رقم اللوحة", "اللوحة"];
const GATE_HEADERS = ["gate", "toll gate", "location", "البوابة"];
const DIR_HEADERS = ["direction", "travel direction", "الاتجاه"];
const AMOUNT_HEADERS = ["amount", "fee", "toll amount", "toll fee", "aed", "المبلغ"];

function normHeader(cell: unknown): string {
  return String(cell ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function findColumn(headers: string[], synonyms: string[]): number | null {
  for (let i = 0; i < headers.length; i += 1) {
    const h = headers[i]!;
    if (synonyms.some((s) => h === s)) return i;
  }
  for (let i = 0; i < headers.length; i += 1) {
    const h = headers[i]!;
    if (synonyms.some((s) => s.length > 3 && h.includes(s))) return i;
  }
  return null;
}

function isTotalRow(values: string[]): boolean {
  const joined = values.join(" ").toLowerCase();
  return joined.includes("total") || joined.includes("المجموع");
}

function parseAmount(raw: unknown): number | null {
  if (raw == null || raw === "") return null;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw < 0) return null;
    return aedNumberToFilsExact(raw);
  }
  const fils = parseAedDecimalToFils(String(raw));
  if (fils == null || fils < 0) return null;
  return fils;
}

function excelSerialToUtc(serial: number): Date | null {
  if (!Number.isFinite(serial)) return null;
  const ms = Math.round((serial - 25569) * 86400 * 1000);
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? null : d;
}

function parseDateTimeCell(
  dateVal: unknown,
  timeVal: unknown,
): Date | null {
  if (dateVal instanceof Date) {
    if (timeVal instanceof Date) {
      return dubaiLocalPartsToUtc({
        year: dateVal.getFullYear(),
        month: dateVal.getMonth() + 1,
        day: dateVal.getDate(),
        hour: timeVal.getHours(),
        minute: timeVal.getMinutes(),
        second: timeVal.getSeconds(),
      });
    }
    return dubaiLocalPartsToUtc({
      year: dateVal.getFullYear(),
      month: dateVal.getMonth() + 1,
      day: dateVal.getDate(),
      hour: dateVal.getHours(),
      minute: dateVal.getMinutes(),
      second: dateVal.getSeconds(),
    });
  }
  if (typeof dateVal === "number") {
    const utc = excelSerialToUtc(dateVal);
    if (!utc) return null;
    return dubaiLocalPartsToUtc({
      year: utc.getUTCFullYear(),
      month: utc.getUTCMonth() + 1,
      day: utc.getUTCDate(),
      hour: utc.getUTCHours(),
      minute: utc.getUTCMinutes(),
      second: utc.getUTCSeconds(),
    });
  }
  const text = String(dateVal ?? "").trim();
  if (!text) return null;
  const m = text.match(
    /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/,
  );
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  let year = Number(m[3]);
  if (year < 100) year += 2000;
  const hour = Number(m[4] ?? "0");
  const minute = Number(m[5] ?? "0");
  const second = Number(m[6] ?? "0");
  if (timeVal != null && timeVal !== "") {
    const tm = String(timeVal).match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
    if (tm) {
      return dubaiLocalPartsToUtc({
        year,
        month,
        day,
        hour: Number(tm[1]),
        minute: Number(tm[2]),
        second: Number(tm[3] ?? "0"),
      });
    }
  }
  return dubaiLocalPartsToUtc({ year, month, day, hour, minute, second });
}

function detectHeaderRow(sheet: ExcelJS.Worksheet): { rowIndex: number; headers: string[] } | null {
  for (let r = 1; r <= Math.min(sheet.rowCount, 20); r += 1) {
    const row = sheet.getRow(r);
    const headers = (row.values as unknown[])
      .slice(1)
      .map((cell) => normHeader(cell));
    if (headers.filter(Boolean).length < 3) continue;
    const hasPlate = findColumn(headers, PLATE_HEADERS) != null;
    const hasAmount = findColumn(headers, AMOUNT_HEADERS) != null;
  const hasTime =
      findColumn(headers, TIME_HEADERS) != null || findColumn(headers, DATE_HEADERS) != null;
    if (hasPlate && hasAmount && hasTime) return { rowIndex: r, headers };
  }
  return null;
}

export async function parseSalikExcelBuffer(buffer: Buffer): Promise<SalikExcelParseResult> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  const sheet = workbook.worksheets[0];
  const rows: ParsedSalikTripRow[] = [];
  const rejected: SalikExcelParseRejected[] = [];
  if (!sheet) {
    return { rows, rejected: [{ row: 0, reason: "NO_SHEET" }] };
  }

  const header = detectHeaderRow(sheet);
  if (!header) {
    return { rows, rejected: [{ row: 0, reason: "HEADER_NOT_FOUND" }] };
  }

  const timeCol =
    findColumn(header.headers, TIME_HEADERS) ?? findColumn(header.headers, DATE_HEADERS);
  const dateCol = findColumn(header.headers, DATE_HEADERS);
  const plateCol = findColumn(header.headers, PLATE_HEADERS)!;
  const gateCol = findColumn(header.headers, GATE_HEADERS);
  const dirCol = findColumn(header.headers, DIR_HEADERS);
  const amountCol = findColumn(header.headers, AMOUNT_HEADERS)!;

  for (let r = header.rowIndex + 1; r <= sheet.rowCount; r += 1) {
    const row = sheet.getRow(r);
    const values = (row.values as unknown[]).slice(1).map((v) => String(v ?? "").trim());
    if (values.every((v) => !v)) continue;
    if (isTotalRow(values)) continue;

    const plate = String(row.getCell(plateCol + 1).value ?? "").trim();
    const gate = gateCol != null ? String(row.getCell(gateCol + 1).value ?? "").trim() : "";
    const direction = dirCol != null ? String(row.getCell(dirCol + 1).value ?? "").trim() : "";
    const amountAed = parseAmount(row.getCell(amountCol + 1).value);
    const occurredAt = parseDateTimeCell(
      dateCol != null && dateCol !== timeCol ? row.getCell(dateCol + 1).value : row.getCell(timeCol! + 1).value,
      dateCol != null && timeCol != null && dateCol !== timeCol
        ? row.getCell(timeCol + 1).value
        : undefined,
    );

    if (!plate) {
      rejected.push({ row: r, reason: "MISSING_PLATE" });
      continue;
    }
    if (!occurredAt) {
      rejected.push({ row: r, reason: "MISSING_TIME" });
      continue;
    }
    if (amountAed == null || amountAed < 0) {
      rejected.push({ row: r, reason: "MISSING_AMOUNT" });
      continue;
    }

    rows.push({ plate, occurredAt, gate, direction, amountAed });
  }

  return { rows, rejected };
}