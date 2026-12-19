"use client";
import { useEffect, useState } from "react";
import { createStore, useStore } from "zustand";
import { fetchSalik, type SalikSummary } from "../api/salik.api";

function sessionStore() {
  return createStore<{ rows: SalikSummary[]; failed: boolean; load: () => Promise<void> }>((set) => ({
    rows: [], failed: false,
    async load() {
      try { set({rows: await fetchSalik(), failed:false}); }
      catch { set({rows:[], failed:true}); }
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
    return () => { stopped = true; clearTimeout(timer); };
  },[store]);
  return state;
}
