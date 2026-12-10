"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/shared/components/ui/button";
import { listTarsFinesStatus, triggerTarsFinesSync, type TarsFinesStatusRow } from "../api/tars-fines.api";

export function TarsFinesStatusChip() {
  const t = useTranslations("RoadLiabilities.tarsSync");
  const [rows, setRows] = useState<TarsFinesStatusRow[]>([]);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setRows(await listTarsFinesStatus());
    } catch {
      setRows([]);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const id = setInterval(() => void refresh(), 30_000);
    return () => clearInterval(id);
  }, [refresh]);

  if (rows.length === 0) return null;
  const primary = rows[0]!;
  const lastPull = primary.salikLastPulledAt ?? primary.finesLastPulledAt;

  async function syncNow() {
    setBusy(true);
    try {
      await triggerTarsFinesSync(primary.companyId);
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-border px-3 py-2 text-sm">
      <span>
        {t("label", {
          company: primary.companyName,
          last: lastPull ? new Date(lastPull).toLocaleString() : t("never"),
          unmatched: primary.unmatchedCount,
        })}
      </span>
      <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => void syncNow()}>
        {t("sync")}
      </Button>
    </div>
  );
}