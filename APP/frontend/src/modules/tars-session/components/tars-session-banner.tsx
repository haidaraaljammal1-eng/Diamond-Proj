"use client";
import styles from "./staff-otp.module.css";

import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useTarsSessionBanner, useTarsSessions } from "../hooks/use-tars-session";
import { TarsOtpCard } from "./tars-otp-card";

export function TarsSessionBanner() {
  const locale = useLocale();
  const t = useTranslations("TarsSession");
  const { actionable } = useTarsSessionBanner();
  const { enabled, submitOtp } = useTarsSessions();

  if (!enabled || !actionable) return null;

  return (
    <div className="mb-4 space-y-3">
      <div className={styles.notice}>
        <p className="font-medium">
          {t("banner.title", { company: actionable.companyName, portal: actionable.portal })}
        </p>
        <p>
          {actionable.lastFailureCode === "PORTAL_LOGIN_OTP_INVALID"
            ? t("otp.rejected")
            : actionable.lastFailureCode === "PORTAL_LOGIN_OTP_TIMEOUT"
              ? t("otp.expired")
              : t(`banner.status.${actionable.sessionStatus}`)}
        </p>
        <Link className="underline" href={`/${locale}/integrations/tars`}>
          {t("banner.action")}
        </Link>
      </div>
      {actionable.sessionStatus === "WAITING_OTP" &&
      (actionable.challengeId || actionable.loginOtpExpiresAt) ? (
        <TarsOtpCard
          key={actionable.challengeId ?? "closed"}
          session={actionable}
          onSubmit={(code, id) => submitOtp(actionable.companyId, actionable.portal, code, id)}
        />
      ) : null}
    </div>
  );
}
