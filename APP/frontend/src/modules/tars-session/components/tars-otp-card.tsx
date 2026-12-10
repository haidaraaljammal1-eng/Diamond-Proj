"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Card } from "@/shared/components/ui/card";
import { Button } from "@/shared/components/ui/button";
import type { TarsSessionRow } from "../types/tars-session.types";

interface Props {
  session: TarsSessionRow;
  onSubmit: (code: string) => Promise<void>;
}

export function TarsOtpCard({ session, onSubmit }: Props) {
  const t = useTranslations("TarsSession");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const secondsLeft = useMemo(() => {
    if (!session.loginOtpExpiresAt) return null;
    return Math.max(0, Math.floor((new Date(session.loginOtpExpiresAt).getTime() - Date.now()) / 1000));
  }, [session.loginOtpExpiresAt]);

  const [tick, setTick] = useState(secondsLeft ?? 0);
  useEffect(() => {
    if (secondsLeft == null) return;
    setTick(secondsLeft);
    const id = setInterval(() => setTick((v) => Math.max(0, v - 1)), 1000);
    return () => clearInterval(id);
  }, [secondsLeft]);

  async function handleSubmit() {
    setBusy(true);
    setError(null);
    try {
      await onSubmit(code);
      setCode("");
    } catch {
      setError(t("otp.error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-4 space-y-3">
      <div>
        <p className="font-medium">{t("otp.title")}</p>
        <p className="text-sm text-muted-foreground">
          {session.companyName} · {session.portal}
        </p>
      </div>
      {secondsLeft != null ? (
        <p className="text-sm">{t("otp.countdown", { seconds: tick })}</p>
      ) : null}
      <input
        className="w-full rounded-md border px-3 py-2"
        inputMode="numeric"
        pattern="[0-9]*"
        maxLength={10}
        value={code}
        onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
        aria-label={t("otp.inputLabel")}
      />
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      <Button variant="primary" disabled={busy || code.length < 4} onClick={() => void handleSubmit()}>
        {t("otp.submit")}
      </Button>
    </Card>
  );
}