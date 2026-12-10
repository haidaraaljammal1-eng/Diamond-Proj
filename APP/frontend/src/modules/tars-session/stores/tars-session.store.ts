import { create } from "zustand";
import type { TarsPortalKind, TarsSessionRow } from "../types/tars-session.types";

interface TarsSessionState {
  sessions: TarsSessionRow[];
  loading: boolean;
  error: string | null;
  setSessions: (rows: TarsSessionRow[]) => void;
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
  upsertSession: (row: TarsSessionRow) => void;
  findActionable: () => TarsSessionRow | null;
}

const ACTIONABLE = new Set(["WAITING_OTP", "ERROR", "LOGGED_OUT"]);

export const useTarsSessionStore = create<TarsSessionState>((set, get) => ({
  sessions: [],
  loading: false,
  error: null,
  setSessions: (sessions) => set({ sessions }),
  setLoading: (loading) => set({ loading }),
  setError: (error) => set({ error }),
  upsertSession: (row) =>
    set((state) => {
      const next = state.sessions.filter(
        (s) => !(s.companyId === row.companyId && s.portal === row.portal),
      );
      next.push(row);
      return { sessions: next.sort((a, b) => a.companyId - b.companyId) };
    }),
  findActionable: () => {
    const rows = get().sessions.filter((s) => s.enabled && ACTIONABLE.has(s.sessionStatus));
    return rows.find((s) => s.sessionStatus === "WAITING_OTP") ?? rows[0] ?? null;
  },
}));

export function sessionKey(companyId: number, portal: TarsPortalKind): string {
  return `${companyId}:${portal}`;
}