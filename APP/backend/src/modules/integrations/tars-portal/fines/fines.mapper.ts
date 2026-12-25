import { createHash } from "node:crypto";
import type { RoadLiabilityType } from "@prisma/client";
import { parsePortalPlate } from "src/modules/integrations/tars-portal/plate";
import type { NormalizedRoadObservationInput } from "src/modules/road-liabilities/road-liability.types";
import type { ParsedSalikTripRow } from "src/modules/integrations/tars-portal/fines/salik-excel.parser";
import { wholeAedToFils } from "src/modules/money/fils";

export interface ParsedTarsFineRow {
  ticketNumber: string;
  plate: string;
  amountAed: number;
  occurredAt: Date;
  externalReference?: string | null;
}

function salikExternalEventId(row: ParsedSalikTripRow): string {
  const plate = parsePortalPlate(row.plate).canonical[0] ?? row.plate.trim();
  const payload = [
    plate,
    row.occurredAt.toISOString(),
    row.gate.trim(),
    row.direction.trim(),
    String(row.amountAed),
  ].join("|");
  return createHash("sha1").update(payload, "utf8").digest("hex");
}

export function mapSalikTripRow(row: ParsedSalikTripRow): NormalizedRoadObservationInput | null {
  const parsed = parsePortalPlate(row.plate);
  if (parsed.confidence === "NONE") return null;
  const plateNumber = parsed.canonical[0] ?? row.plate.trim();
  return {
    sourceKey: "SALIK",
    authoritative: true,
    eventType: "SALIK_TOLL" satisfies RoadLiabilityType,
    externalEventId: salikExternalEventId(row),
    plateNumber,
    occurredAt: row.occurredAt,
    amount: row.amountAed,
    currency: "AED",
    gateId: null,
    locationLabel: [row.gate.trim(), row.direction.trim()].filter(Boolean).join(" · ") || null,
  };
}

export function mapTarsFineRow(row: ParsedTarsFineRow): NormalizedRoadObservationInput | null {
  const ticket = row.ticketNumber.trim();
  if (!ticket) return null;
  const parsed = parsePortalPlate(row.plate);
  if (parsed.confidence === "NONE") return null;
  const plateNumber = parsed.canonical[0] ?? row.plate.trim();
  return {
    sourceKey: "TARS",
    authoritative: true,
    eventType: "RTA_VIOLATION" satisfies RoadLiabilityType,
    externalEventId: ticket,
    plateNumber,
    occurredAt: row.occurredAt,
    amount: wholeAedToFils(row.amountAed),
    currency: "AED",
    externalReference: row.externalReference?.trim() || ticket,
  };
}