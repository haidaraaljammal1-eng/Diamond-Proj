"use client";

import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useTarsSessionBanner, useTarsSessions } from "../hooks/use-tars-session";
import { TarsOtpCard } from "./tars-otp-card";

export function TarsSessionBanner() {
  const locale = useLocale();
  const t = useTranslations("TarsSession");
  const { actionable } = useTarsSessionBanner();
  const { submitOtp } = useTarsSessions();

  if (!actionable) return null;

  return (
    <div className="mb-4 space-y-3">
      <div className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm">
        <p className="font-medium">{t("banner.title", { company: actionable.companyName, portal: actionable.portal })}</p>
        <p>{t(`banner.status.${actionable.sessionStatus}`)}</p>
        <Link className="underline" href={`/${locale}/integrations/tars`}>
          {t("banner.action")}
        </Link>
      </div>
      {actionable.sessionStatus === "WAITING_OTP" ? (
        <TarsOtpCard
          session={actionable}
          onSubmit={(code) => submitOtp(actionable.companyId, actionable.portal, code)}
        />
      ) : null}
    </div>
  );
}
