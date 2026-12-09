import { normalizePlateNumber } from "src/lib/master-data/code";
import {
  EMIRATE_PREFIXES,
  resolveVehiclePlateFields,
} from "src/modules/vehicles/vehicle-plate";

const aliases: Readonly<Record<string, (typeof EMIRATE_PREFIXES)[number]>> = {
  DXB: "DUBAI", AUH: "ABU DHABI", SHJ: "SHARJAH", AJM: "AJMAN",
  UAQ: "UMM AL QUWAIN", RAK: "RAS AL KHAIMAH", FUJ: "FUJAIRAH",
  دبي: "DUBAI", أبوظبي: "ABU DHABI", ابوظبي: "ABU DHABI",
  "أبو ظبي": "ABU DHABI", "ابو ظبي": "ABU DHABI", الشارقة: "SHARJAH",
  عجمان: "AJMAN", "أم القيوين": "UMM AL QUWAIN", "ام القيوين": "UMM AL QUWAIN",
  "رأس الخيمة": "RAS AL KHAIMAH", "راس الخيمة": "RAS AL KHAIMAH", الفجيرة: "FUJAIRAH",
};

export function foldPlateText(raw: string): string {
  const folded = normalizePlateNumber(raw
    // Unicode formatting marks are invisible and not part of a plate.
    .replace(/\p{Cf}/gu, "")
    .replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) - (digit <= "٩" ? 0x660 : 0x6f0)))
    .replace(/[-_/.]/g, " "));
  for (const [alias, emirate] of Object.entries(aliases)) {
    if (folded === alias || folded.startsWith(`${alias} `)) {
      return `${emirate}${folded.slice(alias.length)}`;
    }
  }
  return folded;
}

export interface ParsedPlate {
  emirate: string | null;
  code: string | null;
  number: string | null;
  canonical: string[];
  key: string | null;
  confidence: "FULL" | "NUMBER_ONLY" | "NONE";
}

type PlateInput = string | {
  emirate?: string | null;
  category?: string | null;
  code?: string | null;
  number?: string | null;
  raw?: string | null;
};

function unparsed(raw: string): ParsedPlate {
  return { emirate: null, code: null, number: null,
    canonical: raw ? [normalizePlateNumber(raw)] : [], key: null, confidence: "NONE" };
}

function parseText(raw: string): ParsedPlate {
  const folded = foldPlateText(raw);
  const emirate = EMIRATE_PREFIXES.find((prefix) => folded.startsWith(`${prefix} `)) ?? null;
  const body = emirate ? folded.slice(emirate.length + 1) : folded;
  // The legacy resolver accepts trailing tokens in arbitrary text. Validate the
  // entire grammar here to prevent a junk prefix from becoming a real plate.
  if (!/^(?:[A-Z]{1,3} )?\d+$/.test(body)) return unparsed(raw);
  const { plateCode: code, plateNumber: number } = resolveVehiclePlateFields({ plateNumber: folded });
  if (!number || !/^\d+$/.test(number)) return unparsed(raw);
  const short = code ? `${code} ${number}` : number;
  const canonical = [...new Set([...(emirate ? [`${emirate} ${short}`] : []), short, number])];
  return { emirate, code, number, canonical, key: code ? `${code}|${number}` : null,
    confidence: code ? "FULL" : "NUMBER_ONLY" };
}

export function parsePortalPlate(input: PlateInput): ParsedPlate {
  if (typeof input === "string") return parseText(input);
  const raw = input.raw?.trim() ?? "";
  const parsedRaw = parseText(raw);
  const emirate = input.emirate?.trim() ? foldPlateText(input.emirate) : null;
  const code = input.code?.trim() ? foldPlateText(input.code) : null;
  const number = input.number?.trim() ? foldPlateText(input.number) : null;
  // Category is not a vehicle identity field in Diamond P1; do not infer a code from it.
  if ((emirate && !EMIRATE_PREFIXES.some((prefix) => prefix === emirate)) ||
      (code && !/^[A-Z]{1,3}$/.test(code)) || (number && !/^\d+$/.test(number)) ||
      (emirate && parsedRaw.emirate && emirate !== parsedRaw.emirate) ||
      (code && parsedRaw.code && code !== parsedRaw.code) ||
      (number && parsedRaw.number && number !== parsedRaw.number)) return unparsed(raw);
  if (raw && parsedRaw.confidence === "NONE") return unparsed(raw);
  const combined = [emirate ?? parsedRaw.emirate, code ?? parsedRaw.code, number ?? parsedRaw.number]
    .filter(Boolean).join(" ");
  return combined ? parseText(combined) : unparsed(raw);
}

export function plateMatchKey(vehiclePlateNumber: string | null, vehiclePlateCode?: string | null): string | null {
  if (!vehiclePlateNumber) return null;
  return parsePortalPlate({ raw: vehiclePlateNumber, code: vehiclePlateCode }).key;
}
