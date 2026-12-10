import type { TarsFineSyncKind, TarsPortalKind } from "@prisma/client";
import type { NormalizedRoadObservationInput } from "src/modules/road-liabilities/road-liability.types";

export interface FinesPullRange {
  from: Date;
  to: Date;
}

export interface TarsFinesPullPayload {
  portalBaseUrl?: string;
  rangeFrom?: string;
  rangeTo?: string;
  plateNumber?: string;
  contractId?: string;
}

export interface TarsFinesSourceResult {
  status: "OK" | "NOT_IMPLEMENTED" | "ERROR";
  observations?: NormalizedRoadObservationInput[];
  errorCode?: string;
}

export interface TarsFinesSource {
  pullByContract(
    companyId: number,
    contractId: string,
    range: FinesPullRange,
  ): Promise<TarsFinesSourceResult>;
  pullByPlate(
    companyId: number,
    plateNumber: string,
    range: FinesPullRange,
  ): Promise<TarsFinesSourceResult>;
  pullSince(companyId: number, range: FinesPullRange): Promise<TarsFinesSourceResult>;
}

export interface SalikTripsPullResult {
  status: "OK" | "ERROR";
  buffer?: Buffer;
  errorCode?: string;
}

export interface SalikTripsSource {
  pullTrips(input: {
    companyId: number;
    range: FinesPullRange;
    portalBaseUrl: string;
  }): Promise<SalikTripsPullResult>;
}

export interface TarsFinesIngestStats {
  created: number;
  duplicated: number;
  unmatched: number;
  ambiguous: number;
  rejected: number;
  syncKind: TarsFineSyncKind;
  companyId: number;
  portal: TarsPortalKind;
}