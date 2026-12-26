"use client";

import { useTranslations } from "next-intl";
import { Icon } from "@/shared/components/ui/icon";
import { StatCard } from "@/shared/components/ui/stat-card";
import type { RoadLiabilitySummaryDto } from "../../types/road-liabilities.types";
import { formatConfirmedOpenAmount } from "../../utils/road-liability-format";
import styles from "./road-liabilities-summary.module.css";

export interface RoadLiabilitiesSummaryProps {
  summary: RoadLiabilitySummaryDto | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}

export function RoadLiabilitiesSummaryStrip({
  summary,
  loading,
  error,
  onRetry,
}: RoadLiabilitiesSummaryProps) {
  const t = useTranslations("RoadLiabilities");

  if (error) {
    return (
      <div className={styles.error} role="status">
        <p>{error}</p>
        <button type="button" className={styles.retry} onClick={onRetry}>
          {t("retry")}
        </button>
      </div>
    );
  }

  const pending = loading && !summary;
  const money = (value: number | undefined) =>
    pending ? "—" : formatConfirmedOpenAmount(value ?? 0);

  return (
    <div className={styles.wrap} data-testid="road-liabilities-summary">
      <div className={styles.kpis}>
        <StatCard
          compact
          icon={<Icon name="mdi:boom-gate" size={15} />}
          label={t("kpi.outstandingTolls")}
          value={money(summary?.outstandingSalikTollAmount)}
        />
        <StatCard
          compact
          icon={<Icon name="mdi:parking" size={15} />}
          label={t("kpi.outstandingParking")}
          value={money(summary?.outstandingParkingAmount)}
        />
        <StatCard
          compact
          icon={<Icon name="mdi:car-emergency" size={15} />}
          label={t("kpi.outstandingViolations")}
          value={money(summary?.outstandingViolationAmount)}
        />
        <StatCard
          compact
          className={styles.total}
          icon={<Icon name="mdi:cash-multiple" size={15} />}
          label={t("kpi.outstandingTotal")}
          value={money(summary?.confirmedOpenAmount)}
        />
        <StatCard
          compact
          icon={<Icon name="mdi:alert-circle-outline" size={15} />}
          label={t("kpi.unresolvedExceptions")}
          value={pending ? "—" : (summary?.unresolvedExceptionCount ?? 0)}
        />
      </div>
    </div>
  );
}
