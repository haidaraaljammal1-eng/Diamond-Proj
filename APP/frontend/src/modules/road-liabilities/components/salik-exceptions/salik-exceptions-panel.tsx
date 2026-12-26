"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { usePermissions } from "@/modules/auth";
import { formatFilsAsAed } from "@/shared/utils/fils-money";
import { useSalikExceptions } from "../../hooks/use-salik-exceptions";
import { VIOLATIONS_CHARGE_PERMISSION } from "../../road-liabilities.permissions";
import styles from "./salik-exceptions-panel.module.css";

const HUMAN_REASONS = new Set([
  "PLATE_UNMATCHED",
  "COMPANY_MISMATCH",
  "CUSTODY_UNMATCHED",
  "CUSTODY_AMBIGUOUS",
  "PARKING_DATE_ONLY_UNRESOLVED",
  "CROSS_FEED_IDENTITY_UNRESOLVED",
  "COLLISION_MANUAL",
  "COLLISION_TARS",
  "AMOUNT_CORRECTION",
  "DEFERRED",
  "BLOCKED",
  "PLATE_AMBIGUOUS",
  "PARKING_MULTI_RENTER",
  "IDENTITY_UNRESOLVED",
  "TIMESTAMP_UNRESOLVED",
  "AMOUNT_INVALID",
]);

export function SalikExceptionsPanel({
  companyId,
  search,
}: {
  companyId: number | null;
  search: string;
}) {
  const t = useTranslations("RoadLiabilities");
  const { hasPermission } = usePermissions();
  const canRetry = hasPermission(VIOLATIONS_CHARGE_PERMISSION);
  const { items, page, totalPages, loading, error, retryingId, load, retry } = useSalikExceptions(
    companyId,
    search,
    true,
  );

  return (
    <div className={styles.wrap} data-testid="salik-exceptions-panel">
      {loading ? <p className={styles.muted}>{t("exceptions.loading")}</p> : null}
      {error ? (
        <div className={styles.error} role="status">
          <p>{t("exceptions.loadError")}</p>
          <Button type="button" variant="secondary" size="sm" onClick={() => void load()}>
            {t("retry")}
          </Button>
        </div>
      ) : null}
      {!loading && items.length === 0 ? (
        <p className={styles.muted}>{t("exceptions.empty")}</p>
      ) : null}
      <div className={styles.list}>
        {items.map((item) => {
          const reasonKey = HUMAN_REASONS.has(item.reason) ? item.reason : "GENERIC";
          return (
            <Card key={item.id} className={styles.card}>
              <div className={styles.head}>
                <bdi dir="ltr">{item.plateNumber ?? t("noPlate")}</bdi>
                <span className={styles.reason}>{t(`exceptions.reason.${reasonKey}`)}</span>
              </div>
              <p className={styles.guidance}>{t(`exceptions.guidance.${reasonKey}`)}</p>
              <div className={styles.meta}>
                {item.officialRef ? <bdi dir="ltr">{item.officialRef}</bdi> : null}
                {item.amountFils != null ? (
                  <bdi dir="ltr">{formatFilsAsAed(item.amountFils)}</bdi>
                ) : null}
                <span>
                  {item.retryable ? t("exceptions.retryable") : t("exceptions.needsHuman")}
                </span>
              </div>
              {canRetry && item.retryable ? (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  loading={retryingId === item.id}
                  data-testid="salik-exception-retry"
                  onClick={() => void retry(item.id)}
                >
                  {t("exceptions.retry")}
                </Button>
              ) : null}
            </Card>
          );
        })}
      </div>
      {totalPages > 1 ? (
        <div className={styles.pager}>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={page <= 1}
            onClick={() => void load(page - 1)}
          >
            {t("pagination.previous")}
          </Button>
          <span>
            {t("pagination.page", { page, totalPages })}
          </span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={page >= totalPages}
            onClick={() => void load(page + 1)}
          >
            {t("pagination.next")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
