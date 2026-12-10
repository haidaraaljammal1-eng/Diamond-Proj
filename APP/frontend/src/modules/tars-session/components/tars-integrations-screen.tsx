"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Card } from "@/shared/components/ui/card";
import { Button } from "@/shared/components/ui/button";
import { Switch } from "@/shared/components/ui/switch";
import { useTarsSessions } from "../hooks/use-tars-session";
import { TarsOtpCard } from "./tars-otp-card";
import type { TarsSessionRow } from "../types/tars-session.types";

export function TarsIntegrationsScreen() {
  const t = useTranslations("TarsSession");
  const { sessions, loading, error, loginNow, submitOtp, saveAccount } = useTarsSessions();
  const [dialogRow, setDialogRow] = useState<TarsSessionRow | null>(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");

  if (loading && sessions.length === 0) return <p>{t("loading")}</p>;
  if (error) return <p>{error}</p>;

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("page.title")}</h1>
      {sessions
        .filter((s) => s.sessionStatus === "WAITING_OTP")
        .map((s) => (
          <TarsOtpCard
            key={`${s.companyId}:${s.portal}`}
            session={s}
            onSubmit={(code) => submitOtp(s.companyId, s.portal, code)}
          />
        ))}
      <div className="grid gap-3">
        {sessions.map((row) => (
          <Card key={`${row.companyId}:${row.portal}`} className="p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-medium">{row.companyName}</p>
                <p className="text-sm text-muted-foreground">{row.portal}</p>
              </div>
              <p className="text-sm">{t(`status.${row.sessionStatus}`)}</p>
            </div>
            <ToggleRow
              label={t("page.enabled")}
              checked={row.enabled}
              onChange={(v: boolean) => void saveAccount(row.companyId, row.portal, { enabled: v })}
            />
            <ToggleRow
              label={t("page.dryRun")}
              checked={row.dryRun}
              onChange={(v: boolean) => void saveAccount(row.companyId, row.portal, { dryRun: v })}
            />
            <p className="text-sm">
              {t("page.username")}: {row.loginUsername ?? t("page.notSet")}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => setDialogRow(row)}>
                {t("page.setCredentials")}
              </Button>
              <Button variant="primary" onClick={() => void loginNow(row.companyId, row.portal)}>
                {t("page.loginNow")}
              </Button>
            </div>
          </Card>
        ))}
      </div>
      {dialogRow ? (
        <Card className="p-4 space-y-3">
          <p className="font-medium">{t("page.credentialsDialog")}</p>
          <input className="w-full rounded-md border px-3 py-2" value={username} onChange={(e) => setUsername(e.target.value)} />
          <input
            className="w-full rounded-md border px-3 py-2"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <Button
            variant="primary"
            onClick={() => {
              void saveAccount(dialogRow.companyId, dialogRow.portal, {
                loginUsername: username,
                password,
              }).then(() => {
                setPassword("");
                setDialogRow(null);
              });
            }}
          >
            {t("page.save")}
          </Button>
        </Card>
      ) : null}
    </div>
  );
}

function ToggleRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex items-center justify-between gap-3 text-sm">
      <span>{label}</span>
      <Switch checked={checked} label={label} onChange={onChange} />
    </label>
  );
}