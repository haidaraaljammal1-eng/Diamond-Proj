"use client";

import { useCallback, useEffect } from "react";
import { useTranslations } from "next-intl";
import {
  enqueueTarsLogin,
  listTarsSessions,
  submitTarsLoginOtp,
  updateTarsAccount,
} from "../api/tars-session.api";
import { TarsRealtimeClient } from "../realtime/tars-realtime-client";
import type { TarsPortalKind } from "../types/tars-session.types";
import { useTarsSessionStore } from "../stores/tars-session.store";

const client = new TarsRealtimeClient();

export function useTarsSessions() {
  const t = useTranslations("TarsSession");
  const sessions = useTarsSessionStore((s) => s.sessions);
  const loading = useTarsSessionStore((s) => s.loading);
  const error = useTarsSessionStore((s) => s.error);
  const setSessions = useTarsSessionStore((s) => s.setSessions);
  const setLoading = useTarsSessionStore((s) => s.setLoading);
  const setError = useTarsSessionStore((s) => s.setError);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setSessions(await listTarsSessions());
    } catch {
      setError(t("error.load"));
    } finally {
      setLoading(false);
    }
  }, [setError, setLoading, setSessions, t]);

  useEffect(() => {
    void refresh();
    const stop = client.addHandler({
      onSessions: (rows) => setSessions(rows),
      onStatus: () => undefined,
    });
    const poll = setInterval(() => void refresh(), 3000);
    return () => {
      stop();
      clearInterval(poll);
    };
  }, [refresh, setSessions]);

  const loginNow = useCallback(
    async (companyId: number, portal: TarsPortalKind) => {
      await enqueueTarsLogin(companyId, portal);
      await refresh();
    },
    [refresh],
  );

  const submitOtp = useCallback(
    async (companyId: number, portal: TarsPortalKind, code: string) => {
      await submitTarsLoginOtp(companyId, portal, code);
      await refresh();
    },
    [refresh],
  );

  const saveAccount = useCallback(
    async (
      companyId: number,
      portal: TarsPortalKind,
      patch: { enabled?: boolean; dryRun?: boolean; loginUsername?: string; password?: string },
    ) => {
      await updateTarsAccount(companyId, portal, patch);
      await refresh();
    },
    [refresh],
  );

  return { sessions, loading, error, refresh, loginNow, submitOtp, saveAccount };
}

export function useTarsSessionBanner() {
  const actionable = useTarsSessionStore((s) => s.findActionable());
  return { actionable };
}