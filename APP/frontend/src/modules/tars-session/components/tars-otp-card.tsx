"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Card } from "@/shared/components/ui/card";
import { Button } from "@/shared/components/ui/button";
import type { TarsSessionRow } from "../types/tars-session.types";
import styles from "./staff-otp.module.css";

interface Props {
  session: TarsSessionRow;
  onSubmit: (code: string, challengeId: string) => Promise<void>;
}

function formatCountdown(seconds: number) {
  const safe = Math.max(0, seconds);
  const mm = Math.floor(safe / 60);
  const ss = safe % 60;
  return `${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`;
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
  const countdown = formatCountdown(tick);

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
    <Card className={styles.panel} data-testid="tars-otp-card">
      <div className={styles.otpLead}>
        <p className={styles.otpTitle}>{t("otp.title")}</p>
        <p className={styles.otpMeta}>
          <span>{session.companyName}</span>
          <span aria-hidden> · </span>
          <span>{session.portal}</span>
        </p>
        {session.maskedDestination ? (
          <p className={styles.otpDestination}>
            <span className={styles.otpDestinationLabel}>{t("otp.destination")}</span>
            <bdi dir="ltr">{session.maskedDestination}</bdi>
          </p>
        ) : null}
        {!verifying && tick > 0 ? (
          <p className={styles.otpCountdown} role="timer" aria-live="polite">
            {t("otp.countdown", { time: countdown })}
          </p>
        ) : null}
      </div>
      {verifying ? (
        <p role="status" className={styles.otpStatus}>
          {t("otp.verifying")}
        </p>
      ) : !tick || !session.challengeId ? (
        <p role="status" className={styles.otpStatus}>
          {t("otp.expired")}
        </p>
      ) : (
        <div className={styles.otpActions}>
          <input
            className={styles.otpInput}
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
          <Button
            variant="primary"
            size="md"
            disabled={busy || code.length < 4}
            onClick={() => void handleSubmit()}
          >
            {t("otp.submit")}
          </Button>
          {error ? (
            <p role="alert" className={styles.otpError}>
              {error}
            </p>
          ) : null}
        </div>
      )}
    </Card>
  );
}