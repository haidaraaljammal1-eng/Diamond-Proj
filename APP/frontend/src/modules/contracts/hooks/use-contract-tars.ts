"use client";

import { useEffect, useRef } from "react";
import type { ApiRequestError } from "@/infrastructure/api/errors";
import { useContractTarsStore } from "../stores/contract-tars.store";
import type { ContractTarsLoadStatus } from "../stores/contract-tars.store";
import type { ContractTarsStateDto } from "../types/tars.types";
import type { TarsOfficialOperationKey } from "../types/tars.types";
import {
  closeContractTarsAgreement,
  retryContractTarsOperation,
  openContractTarsStream,
} from "../api/tars.api";
import { contractTarsNeedsActivePolling } from "../utils/tars-polling";

export interface UseContractTarsResult {
  tars: ContractTarsStateDto | null;
  status: ContractTarsLoadStatus;
  error: ApiRequestError | null;
  resume: (key: TarsOfficialOperationKey, employeeName?: string) => Promise<void>;
  closeTarsAgreement: () => Promise<void>;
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
    async resume(key, employeeName) {
      const jobId = state?.operationDetails?.[key]?.portalJobId;
      if (!isCurrent || !contractId || !jobId) throw Error("STALE_JOB");
      await retryContractTarsOperation(contractId, key, jobId, employeeName);
      await refresh();
    },
    async closeTarsAgreement() {
      if (!isCurrent || !contractId) throw Error("STALE_CONTRACT");
      await closeContractTarsAgreement(contractId);
      await refresh();
    },
    refresh,
  };
}
