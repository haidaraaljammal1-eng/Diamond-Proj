"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/shared/components/ui/button";
import { formatFilsAsAed } from "@/shared/utils/fils-money";
import type { ContractRoadLiabilityFinanceDto } from "../../types/contract.types";
import styles from "./contract-road-liability-finance.module.css";

export function ContractRoadLiabilityFinanceSection({
  finance,
  onOpenLiability,
}: {
  finance: ContractRoadLiabilityFinanceDto | undefined;
  onOpenLiability?: (id: string) => void;
}) {
  const t = useTranslations("Contracts");
  if (!finance || (finance.items.length === 0 && finance.outstandingTotal === 0)) {
    return null;
  }

  return (
    <section className={styles.section} data-testid="contract-road-liability-finance">
      <p className={styles.title}>{t("detail.roadFinanceTitle")}</p>
      <dl className={styles.totals}>
        <div>
          <dt>{t("detail.roadFinanceTolls")}</dt>
          <dd dir="ltr">{formatFilsAsAed(finance.outstandingTollAmount)}</dd>
        </div>
        <div>
          <dt>{t("detail.roadFinanceParking")}</dt>
          <dd dir="ltr">{formatFilsAsAed(finance.outstandingParkingAmount)}</dd>
        </div>
        <div>
          <dt>{t("detail.roadFinanceViolations")}</dt>
          <dd dir="ltr">{formatFilsAsAed(finance.outstandingViolationAmount)}</dd>
        </div>
        <div>
          <dt>{t("detail.roadFinanceTotal")}</dt>
          <dd dir="ltr">{formatFilsAsAed(finance.outstandingTotal)}</dd>
        </div>
      </dl>
      <ul className={styles.list}>
        {finance.items.map((item) => (
          <li key={item.id} className={styles.item}>
            <span>{t(`detail.roadFinanceType.${item.type}`)}</span>
            <bdi dir="ltr">
              {formatFilsAsAed(item.customerChargeAmount ?? item.officialAmount ?? 0)}
            </bdi>
            <span>
              {item.postClose
                ? t("detail.roadFinancePostClose")
                : item.settled
                  ? t("detail.roadFinanceSettled")
                  : t("detail.roadFinanceOpen")}
            </span>
            {onOpenLiability ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => onOpenLiability(item.id)}
              >
                {t("detail.roadFinanceOpenItem")}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
