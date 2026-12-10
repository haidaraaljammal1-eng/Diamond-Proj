"use client";

import { create } from "zustand";
import { normalizeApiError } from "@/infrastructure/api/errors";
import type { ApiRequestError } from "@/infrastructure/api/errors";
import { getContractTarsState } from "../api/tars.api";
import type { ContractTarsStateDto } from "../types/tars.types";
import {
  CONTRACT_TARS_POLL_MS,
  contractTarsNeedsActivePolling,
} from "../utils/tars-polling";

export type ContractTarsLoadStatus = "idle" | "loading" | "ready" | "error";

interface ContractTarsState {
  contractId: string | null;
  state: ContractTarsStateDto | null;
  status: ContractTarsLoadStatus;
  error: ApiRequestError | null;
  load: (contractId: string, options?: { force?: boolean }) => Promise<void>;
  refresh: () => Promise<void>;
  clear: () => void;
}

let inFlight: Promise<void> | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;

function stopPoll() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function schedulePoll(get: () => ContractTarsState) {
  stopPoll();
  const { contractId, state } = get();
  if (!contractId || !contractTarsNeedsActivePolling(state)) return;
  pollTimer = setInterval(() => {
    void get().load(contractId, { force: true });
  }, CONTRACT_TARS_POLL_MS);
}

export const useContractTarsStore = create<ContractTarsState>((set, get) => ({
  contractId: null,
  state: null,
  status: "idle",
  error: null,
  load(contractId, options = {}) {
    const current = get();
    if (
      !options.force &&
      current.contractId === contractId &&
      (current.status === "loading" || current.status === "ready" || current.status === "error")
    ) {
      if (current.status === "loading") return inFlight ?? Promise.resolve();
      schedulePoll(get);
      return Promise.resolve();
    }

    set({ contractId, status: "loading", error: options.force ? current.error : null });
    inFlight = (async () => {
      try {
        const state = await getContractTarsState(contractId);
        if (get().contractId !== contractId) return;
        set({ state, status: "ready", error: null });
        schedulePoll(get);
      } catch (error) {
        if (get().contractId !== contractId) return;
        set({ state: null, status: "error", error: normalizeApiError(error) });
        stopPoll();
      }
    })().finally(() => {
      inFlight = null;
    });
    return inFlight;
  },
  refresh() {
    const id = get().contractId;
    if (!id) return Promise.resolve();
    return get().load(id, { force: true });
  },
  clear() {
    stopPoll();
    set({ contractId: null, state: null, status: "idle", error: null });
  },
}));