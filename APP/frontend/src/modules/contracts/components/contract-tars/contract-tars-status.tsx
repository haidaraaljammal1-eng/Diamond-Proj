"use client";

import { useMemo, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Chip } from "@/shared/components/ui/chip";
import { Button } from "@/shared/components/ui/button";
import { CompanyIdentity } from "@/shared/components/company-identity";
import { IntegrationStatusRow } from "@/shared/components/integration-status-row";
import { usePermissions } from "@/modules/auth/hooks/use-permissions";
import { useContractTars } from "../../hooks/use-contract-tars";
import {
  TARS_OFFICIAL_OPERATION_ORDER,
  getTarsSectionView,
} from "../../utils/tars-status";
import {
  contractTarsEvidenceUrl,
  retryContractTarsOperation,
} from "../../api/tars.api";
import { isRetryablePortalDetail } from "../../utils/tars-operation-api";
import type { TarsOfficialOperationKey } from "../../types/tars.types";
import { ContractTarsRenterOtpDialog } from "./contract-tars-renter-otp-dialog";
import styles from "./contract-tars-status.module.css";

export interface ContractTarsStatusProps {
  contractId: string;
}

export function ContractTarsStatus({ contractId }: ContractTarsStatusProps) {
  const t = useTranslations("Contracts.tars");
  const format = useFormatter();
  const { hasPermission } = usePermissions();
  const canOperate = hasPermission("tars.operate");
  const canManage = hasPermission("tars.manage");
  const { tars, status, refresh } = useContractTars(contractId);
  const view = getTarsSectionView(status, tars);
  const [otpOpen, setOtpOpen] = useState(false);
  const [retryBusy, setRetryBusy] = useState<string | null>(null);

  const renterOtpWaiting = useMemo(
    () =>
      tars?.operationDetails?.createRental?.waitingFor === "RENTER_OTP" &&
      tars.operationDetails.createRental.status === "WAITING_OTP",
    [tars],
  );

  async function onRetry(key: TarsOfficialOperationKey) {
    setRetryBusy(key);
    try {
      await retryContractTarsOperation(contractId, key);
      await refresh();
    } finally {
      setRetryBusy(null);
    }
  }

  return (
    <section className={styles.section} data-testid="contract-tars">
      <div className={styles.head}>
        <div className={styles.heading}>
          <p className={styles.title}>{t("title")}</p>
          {view.kind === "ready" && view.summary.company ? (
            <>
              <span className={styles.sep} aria-hidden="true">
                ·
              </span>
              <CompanyIdentity company={view.summary.company} compact />
            </>
          ) : null}
        </div>
        <div className={styles.headActions}>
          {view.kind === "ready" ? (
            <Chip tone={view.summary.connection.tone} dot>
              {t(view.summary.connection.translationKey)}
            </Chip>
          ) : null}
          {renterOtpWaiting && canOperate ? (
            <Button type="button" size="sm" variant="secondary" onClick={() => setOtpOpen(true)}>
              {t("renterOtpTitle")}
            </Button>
          ) : null}
        </div>
      </div>

      {view.kind === "loading" ? (
        <div className={styles.skeletonList} aria-hidden="true">
          <span className={styles.skeleton} />
          <span className={styles.skeleton} />
          <span className={styles.skeleton} />
        </div>
      ) : null}

      {view.kind === "error" ? (
        <p className={styles.error} role="status">
          {t("error")}
        </p>
      ) : null}

      {view.kind === "ready" ? (
        <>
          {view.summary.configured ? null : (
            <p className={styles.hint}>{t("notConnectedHint")}</p>
          )}

          {view.summary.externalRentalDid ? (
            <div className={styles.kv}>
              <span>{t("rentalDid")}</span>
              <bdi className={styles.reference}>{view.summary.externalRentalDid}</bdi>
            </div>
          ) : null}

          {view.summary.lastSuccessfulSyncAt ? (
            <div className={styles.kv}>
              <span>{t("lastSync")}</span>
              <b>
                {format.dateTime(new Date(view.summary.lastSuccessfulSyncAt), {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
              </b>
            </div>
          ) : null}

          <div className={styles.rows}>
            {TARS_OFFICIAL_OPERATION_ORDER.map((key) => {
              const row = view.summary.rows.find((r) => r.key === key);
              if (!row) return null;
              const detail = tars?.operationDetails?.[key];
              const hint =
                detail?.waitingFor != null
                  ? t(`waitingFor.${detail.waitingFor as "RENTER_OTP" | "OPEN" | "PORTAL_OTP"}`)
                  : null;
              const meta = [
                detail && detail.attempt > 0 ? t("attempt", { count: detail.attempt }) : null,
                detail?.lastErrorCode ? t("lastError", { code: detail.lastErrorCode }) : null,
                hint,
              ]
                .filter(Boolean)
                .join(" · ");
              const showRetry =
                canOperate && detail != null && isRetryablePortalDetail(detail.status);
              return (
                <div key={key} className={styles.rowBlock}>
                  <IntegrationStatusRow
                    label={t(`operation.${key}`)}
                    status={t(`status.${row.presentation.status}`)}
                    tone={row.presentation.tone}
                    syncing={row.presentation.syncing}
                  />
                  {meta ? <p className={styles.meta}>{meta}</p> : null}
                  <div className={styles.rowActions}>
                    {showRetry ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        loading={retryBusy === key}
                        onClick={() => void onRetry(key)}
                      >
                        {t("retry")}
                      </Button>
                    ) : null}
                    {canManage && detail?.evidenceKey ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          window.open(contractTarsEvidenceUrl(detail.evidenceKey!), "_blank", "noopener")
                        }
                      >
                        {t("evidenceLink")}
                      </Button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </>
      ) : null}

      <ContractTarsRenterOtpDialog
        contractId={contractId}
        open={otpOpen}
        onClose={() => setOtpOpen(false)}
        onVerified={() => void refresh()}
      />
    </section>
  );
}