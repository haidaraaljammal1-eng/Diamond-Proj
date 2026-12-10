"use client";

import { useEffect, useRef } from "react";
import type { ApiRequestError } from "@/infrastructure/api/errors";
import { useContractTarsStore } from "../stores/contract-tars.store";
import type { ContractTarsLoadStatus } from "../stores/contract-tars.store";
import type { ContractTarsStateDto } from "../types/tars.types";
import { openContractTarsStream } from "../api/tars.api";
import { contractTarsNeedsActivePolling } from "../utils/tars-polling";

export interface UseContractTarsResult {
  tars: ContractTarsStateDto | null;
  status: ContractTarsLoadStatus;
  error: ApiRequestError | null;
  refresh: () => Promise<void>;
}

export function useContractTars(contractId: string | null): UseContractTarsResult {
  const loadedId = useContractTarsStore((state) => state.contractId);
  const state = useContractTarsStore((state) => state.state);
  const status = useContractTarsStore((state) => state.status);
  const error = useContractTarsStore((state) => state.error);
  const load = useContractTarsStore((state) => state.load);
  const refresh = useContractTarsStore((state) => state.refresh);
  const streamRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (contractId) void load(contractId);
  }, [contractId, load]);

  useEffect(() => {
    streamRef.current?.();
    streamRef.current = null;
    if (!contractId || !contractTarsNeedsActivePolling(state)) return;
    streamRef.current = openContractTarsStream(contractId, () => {
      void refresh();
    });
    return () => {
      streamRef.current?.();
      streamRef.current = null;
    };
  }, [contractId, state, refresh]);

  const isCurrent = contractId != null && loadedId === contractId;

  return {
    tars: isCurrent ? state : null,
    status: isCurrent ? status : "loading",
    error: isCurrent ? error : null,
    refresh,
  };
}