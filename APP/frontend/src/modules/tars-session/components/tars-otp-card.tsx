"use client";
import styles from "./staff-otp.module.css";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Card } from "@/shared/components/ui/card";
import { Button } from "@/shared/components/ui/button";
import type { TarsSessionRow } from "../types/tars-session.types";

interface Props {
  session: TarsSessionRow;
  onSubmit: (code: string, challengeId: string) => Promise<void>;
}

export function TarsOtpCard({ session, onSubmit }: Props) {
  const t = useTranslations("TarsSession");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const expiryMs = session.loginOtpExpiresAt ? new Date(session.loginOtpExpiresAt).getTime() : null;
  const [tick, setTick] = useState(() =>
    Math.max(0, Math.floor(((expiryMs ?? 0) - Date.now()) / 1000)),
  );

  useEffect(() => {
    if (expiryMs == null) return;
    const update = () => setTick(Math.max(0, Math.floor((expiryMs - Date.now()) / 1000)));
    const timeoutId = setTimeout(update, 0);
    const id = setInterval(update, 1000);
    return () => {
      clearTimeout(timeoutId);
      clearInterval(id);
    };
  }, [expiryMs]);

  const [submitted, setSubmitted] = useState(false);
  const verifying = submitted || session.otpState === "verifying";
  async function handleSubmit() {
    if (!session.challengeId || busy || verifying || !expiryMs || Date.now() >= expiryMs) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(code, session.challengeId);
      setSubmitted(true);
      setCode("");
    } catch {
      setError(t("otp.error"));
    } finally {
      setCode("");
      setBusy(false);
    }
  }

  return (
    <Card className={styles.panel}>
      <div>
        <p className="font-medium">{t("otp.title")}</p>
        <p className="text-sm text-muted-foreground">
          {session.companyName} · {session.portal}
        </p>
        <bdi dir="ltr">{session.maskedDestination}</bdi>
        {!verifying && tick > 0 ? <p>{t("otp.countdown", { seconds: tick })}</p> : null}
      </div>
      {verifying ? (
        <p role="status">{t("otp.verifying")}</p>
      ) : !tick || !session.challengeId ? (
        <p role="status">{t("otp.expired")}</p>
      ) : (
        <>
          <input
            className="w-full rounded-md border px-3 py-2"
            type="password"
            dir="ltr"
            autoComplete="off"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={10}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            aria-label={t("otp.inputLabel")}
          />
          {error ? <p role="alert">{error}</p> : null}
          <Button
            variant="primary"
            disabled={busy || code.length < 4}
            onClick={() => void handleSubmit()}
          >
            {t("otp.submit")}
          </Button>
        </>
      )}
    </Card>
  );
}
