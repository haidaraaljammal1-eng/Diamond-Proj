"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useTarsSessionBanner, useTarsSessions } from "../hooks/use-tars-session";
import { TarsOtpCard } from "./tars-otp-card";
import styles from "./staff-otp.module.css";

export function TarsSessionBanner() {
  const locale = useLocale();
  const pathname = usePathname();
  const t = useTranslations("TarsSession");
  const { actionable } = useTarsSessionBanner();
  const { enabled, submitOtp, sessions } = useTarsSessions();

  const onIntegrations = pathname.includes("/integrations/tars");

  if (!enabled) return null;

  if (onIntegrations) return null;

  const otpSessions = sessions.filter(
    (session) => session.sessionStatus === "WAITING_OTP" && !!session.challengeId,
  );

  if (otpSessions.length > 0) {
    return (
      <div className={styles.stack} data-testid="tars-session-banner">
        {otpSessions.map((session) => (
          <TarsOtpCard
            key={session.challengeId}
            session={session}
            onSubmit={(code, id) => submitOtp(session.companyId, session.portal, code, id)}
          />
        ))}
      </div>
    );
  }

  if (!actionable) return null;

  return (
    <div className={styles.notice} data-testid="tars-session-banner">
      <p className={styles.noticeTitle}>
        {t("banner.title", { company: actionable.companyName, portal: actionable.portal })}
      </p>
      <p>
        {actionable.lastFailureCode === "PORTAL_LOGIN_OTP_INVALID"
          ? t("otp.rejected")
          : actionable.lastFailureCode === "PORTAL_LOGIN_OTP_TIMEOUT"
            ? t("otp.expired")
            : t(`banner.status.${actionable.sessionStatus}`)}
      </p>
      <Link className={styles.noticeLink} href={`/${locale}/integrations/tars`}>
        {t("banner.action")}
      </Link>
    </div>
  );
}