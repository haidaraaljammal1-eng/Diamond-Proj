"use client";
import { useEffect, useState } from "react";
import { createStore, useStore } from "zustand";
import { fetchSalik, type SalikSummary } from "../api/salik.api";

function sessionStore() {
  return createStore<{
    rows: SalikSummary[];
    failed: boolean;
    loading: boolean;
    load: () => Promise<void>;
    refresh: () => Promise<void>;
  }>((set, get) => ({
    rows: [],
    failed: false,
    loading: true,
    async refresh() {
      await get().load();
    },
    async load() {
      const hadRows = get().rows.length > 0;
      if (!hadRows) set({ loading: true });
      try {
        set({ rows: await fetchSalik(), failed: false, loading: false });
      } catch {
        set({
          rows: hadRows ? get().rows : [],
          failed: true,
          loading: false,
        });
      }
    },
  }));
}

export function useSalik() {
  const [store] = useState(sessionStore);
  const state = useStore(store);
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function reload() {
      await store.getState().load();
      if (!stopped) timer = setTimeout(reload, 60000);
    }
    void reload();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [store]);
  return state;
}
