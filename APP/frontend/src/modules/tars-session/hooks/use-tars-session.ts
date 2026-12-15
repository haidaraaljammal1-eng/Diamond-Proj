"use client";

import { usePermissions } from "@/modules/auth/hooks/use-permissions";
import { useCallback, useEffect, useRef } from "react";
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
let revision = 0;

async function waitForStaffAccessToken(maxMs = 15_000): Promise<void> {
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch("/api/auth/session", {
        credentials: "include",
        cache: "no-store",
        signal: AbortSignal.timeout(5_000),
      });
      if (response.ok) {
        const session = (await response.json()) as { accessToken?: string };
        if (session.accessToken) return;
      }
    } catch {
      /* retry */
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 250);
    });
  }
}

export function useTarsSessions(subscribe = true) {
  const { hasPermission } = usePermissions();
  const enabled = hasPermission("tars.operate") || hasPermission("tars.manage");
  const t = useTranslations("TarsSession");
  const tRef = useRef(t);
  tRef.current = t;
  const sessions = useTarsSessionStore((s) => s.sessions);
  const loading = useTarsSessionStore((s) => s.loading);
  const error = useTarsSessionStore((s) => s.error);
  const setSessions = useTarsSessionStore((s) => s.setSessions);
  const setLoading = useTarsSessionStore((s) => s.setLoading);
  const setError = useTarsSessionStore((s) => s.setError);

  const refresh = useCallback(async () => {
    const seq = ++revision;
    setLoading(true);
    setError(null);
    try {
      await waitForStaffAccessToken();
      const rows = await listTarsSessions();
      if (seq === revision) setSessions(rows);
    } catch {
      if (seq === revision) {
        setSessions([]);
        setError(tRef.current("error.load"));
      }
    } finally {
      setLoading(false);
    }
  }, [setError, setLoading, setSessions]);

  useEffect(() => {
    if (!subscribe) return;
    if (!enabled) {
      setSessions([]);
      return;
    }
    let stopRealtime: (() => void) | undefined;
    let cancelled = false;
    void refresh().then(() => {
      if (cancelled) return;
      stopRealtime = client.addHandler({
        onSessions: (rows) => {
          if (!cancelled) {
            revision++;
            setSessions(rows);
          }
        },
        onStatus: () => undefined,
      });
    });
    const poll = setInterval(() => {
      if (!cancelled) void refresh();
    }, 10_000);
    return () => {
      cancelled = true;
      revision++;
      stopRealtime?.();
      clearInterval(poll);
    };
  }, [refresh, setSessions, enabled, subscribe]);

  const loginNow = useCallback(
    async (companyId: number, portal: TarsPortalKind) => {
      await enqueueTarsLogin(companyId, portal);
      await refresh();
    },
    [refresh],
  );

  const submitOtp = useCallback(
    async (companyId: number, portal: TarsPortalKind, code: string, challengeId: string) => {
      try {
        await submitTarsLoginOtp(companyId, portal, code, challengeId);
      } finally {
        await refresh();
      }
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

  return { enabled, sessions, loading, error, refresh, loginNow, submitOtp, saveAccount };
}

export function useTarsSessionBanner() {
  const actionable = useTarsSessionStore((s) => s.findActionable());
  return { actionable };
}
