import type { ContractTarsStateDto, TarsOperationStatus } from "../types/tars.types";

const IN_FLIGHT_PROJECTION: ReadonlySet<TarsOperationStatus> = new Set([
  "PENDING",
  "PROCESSING",
  "SUBMITTING",
  "PENDING_PROVIDER",
]);

const IN_FLIGHT_PORTAL = new Set([
  "QUEUED",
  "RUNNING",
  "WAITING_OTP",
  "WAITING_INPUT",
]);

export function contractTarsNeedsActivePolling(state: ContractTarsStateDto | null): boolean {
  if (!state) return false;
  if (Object.values(state.operations).some((s) => IN_FLIGHT_PROJECTION.has(s))) return true;
  if (!state.operationDetails) return false;
  return Object.values(state.operationDetails).some((d) => IN_FLIGHT_PORTAL.has(d.status));
}

export const CONTRACT_TARS_POLL_MS = 5_000;