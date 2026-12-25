"use client";

import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import type { VehicleTarsOpenAgreementDto } from "../../types/vehicle.types";
import styles from "./vehicle-tars-open-warning.module.css";

export interface VehicleTarsOpenWarningProps {
  warning: VehicleTarsOpenAgreementDto | null;
  className?: string;
  "data-testid"?: string;
}

export function VehicleTarsOpenWarning({
  warning,
  className,
  "data-testid": testId = "vehicle-tars-open-warning",
}: VehicleTarsOpenWarningProps) {
  const t = useTranslations("Vehicles.tarsOpenAgreement");
  const locale = useLocale();
  if (!warning) return null;

  const ref =
    warning.externalRentalDid?.trim() ||
    warning.manualTarsReference?.trim() ||
    warning.contractNumber;

  return (
    <div
      className={[styles.banner, className].filter(Boolean).join(" ")}
      role="status"
      data-testid={testId}
    >
      <p className={styles.title}>{t("title")}</p>
      <p className={styles.body}>
        {t("body", {
          contractNumber: warning.contractNumber,
          reference: ref,
        })}
      </p>
      {warning.canViewContract ? (
        <Link
          className={styles.link}
          href={`/${locale}/contracts/${warning.contractId}/contract`}
          data-testid={`${testId}-contract-link`}
        >
          {t("viewContract")}
        </Link>
      ) : null}
    </div>
  );
}