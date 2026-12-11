import type { PrismaClient } from "@prisma/client";
import type { Tx } from "src/lib/db/transaction";
import { normalizePlateNumber } from "src/lib/master-data/code";

import { parsePortalPlate, plateMatchKey } from "src/modules/integrations/tars-portal/plate";

type Db = PrismaClient | Tx;

/**
 * Resolve a Diamond Vehicle from provider-neutral identifiers.
 * Never creates Vehicle records. Unresolved identifiers stay unmatched.
 */
function fleetCountForPlateNumber(
  candidates: { plateNumber: string | null }[],
  number: string,
): number {
  let count = 0;
  for (const candidate of candidates) {
    if (!candidate.plateNumber) continue;
    if (parsePortalPlate(candidate.plateNumber).number === number) count += 1;
  }
  return count;
}

export function createVehicleMatchService(prisma: Db) {
  async function loadPlateCandidates() {
    return prisma.vehicle.findMany({
      where: { plateNumber: { not: null } },
      select: { id: true, plateNumber: true },
    });
  }

  async function matchVehicle(input: {
    vehicleId?: number | null;
    plateNumber?: string | null;
    externalVehicleRef?: string | null;
  }): Promise<{ vehicleId: number | null; plateNumberNormalized: string | null;
    matchMethod?: "ID" | "EXACT" | "CODE_NUMBER" | "EXTERNAL_REF" | null;
    ambiguous?: boolean;
  }> {
    const plateNumberNormalized = input.plateNumber
      ? normalizePlateNumber(input.plateNumber)
      : null;

    if (input.vehicleId != null) {
      const byId = await prisma.vehicle.findUnique({
        where: { id: input.vehicleId },
        select: { id: true, plateNumber: true },
      });
      if (byId) {
        return {
          vehicleId: byId.id,
          matchMethod: "ID", ambiguous: false,
          plateNumberNormalized: plateNumberNormalized ?? byId.plateNumber,
        };
      }
    }

    if (plateNumberNormalized) {
      const byPlate = await prisma.vehicle.findUnique({
        where: { plateNumber: plateNumberNormalized },
        select: { id: true, plateNumber: true },
      });
      if (byPlate) {
        const parsedInput = input.plateNumber?.trim()
          ? parsePortalPlate(input.plateNumber)
          : null;
        if (parsedInput?.confidence === "NUMBER_ONLY" && parsedInput.number) {
          const candidates = await loadPlateCandidates();
          if (fleetCountForPlateNumber(candidates, parsedInput.number) > 1) {
            return { vehicleId: null, plateNumberNormalized, matchMethod: null, ambiguous: true };
          }
        }
        return { vehicleId: byPlate.id, plateNumberNormalized: byPlate.plateNumber, matchMethod: "EXACT", ambiguous: false };
      }
    }

    if (input.plateNumber?.trim()) {
      const parsed = parsePortalPlate(input.plateNumber);
      const plateNumber = parsed.number;
      if (plateNumber) {
        const candidates = await loadPlateCandidates();
        if (!parsed.code && fleetCountForPlateNumber(candidates, plateNumber) > 1) {
          return { vehicleId: null, plateNumberNormalized, matchMethod: null, ambiguous: true };
        }
        const matches = candidates.filter((candidate) => {
          if (!candidate.plateNumber) return false;
          const stored = parsePortalPlate(candidate.plateNumber);
          if (stored.number !== plateNumber) return false;
          if (!parsed.code) {
            return fleetCountForPlateNumber(candidates, plateNumber) === 1;
          }
          return plateMatchKey(candidate.plateNumber) === parsed.key &&
            !(stored.emirate && parsed.emirate && stored.emirate !== parsed.emirate);
        });
        if (matches.length > 1) return { vehicleId: null, plateNumberNormalized, matchMethod: null, ambiguous: true };
        const match = matches[0];
        if (match) {
          const stored = parsePortalPlate(match.plateNumber ?? "");
          if (!(stored.emirate && parsed.emirate && stored.emirate !== parsed.emirate)) {
            return { vehicleId: match.id, plateNumberNormalized: match.plateNumber,
              matchMethod: "CODE_NUMBER", ambiguous: false };
          }
        }
      }
    }

    const externalRef = input.externalVehicleRef?.trim() || null;
    if (externalRef) {
      // externalId is unique per company, and an incoming road liability names
      // no company. Match across companies and only accept an unambiguous hit,
      // so a shared id in both fleets never silently attributes to the wrong car.
      const externalMatches = await prisma.vehicle.findMany({
        where: { externalId: externalRef },
        select: { id: true, plateNumber: true },
        take: 2,
      });
      const byExternal = externalMatches.length === 1 ? externalMatches[0] : null;
      if (byExternal) {
        return {
          vehicleId: byExternal.id,
          matchMethod: "EXTERNAL_REF", ambiguous: false,
          plateNumberNormalized: plateNumberNormalized ?? byExternal.plateNumber,
        };
      }
      if (externalMatches.length > 1) return { vehicleId: null, plateNumberNormalized, matchMethod: null, ambiguous: true };
    }

    return { vehicleId: null, plateNumberNormalized, matchMethod: null, ambiguous: false };
  }

  return { matchVehicle };
}
