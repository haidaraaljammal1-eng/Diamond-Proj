"use client";

import { useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Chip } from "@/shared/components/ui/chip";
import { Button } from "@/shared/components/ui/button";
import { CompanyIdentity } from "@/shared/components/company-identity";
import { IntegrationStatusRow } from "@/shared/components/integration-status-row";
import { usePermissions } from "@/modules/auth/hooks/use-permissions";
import { useContractTars } from "../../hooks/use-contract-tars";
import { useContract } from "../../hooks/use-contract";
import { Dialog } from "@/shared/components/ui/dialog";
import {
  TARS_STAFF_VISIBLE_OPERATIONS,
  getTarsSectionView,
} from "../../utils/tars-status";
import type { TarsCloseIneligibilityReason } from "../../types/tars.types";
import { contractTarsEvidenceUrl } from "../../api/tars.api";
import { portalLabel, isRetryablePortalDetail } from "../../utils/tars-operation-api";
import { formatFuelLevelEighths } from "../../utils/reconciliation-fuel-format";
import type { TarsOfficialOperationKey } from "../../types/tars.types";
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
  const { tars, status, resume, closeTarsAgreement } = useContractTars(contractId);
  const { detail: contractDetail } = useContract();
  const tStatus = useTranslations("Contracts.status");
  const view = getTarsSectionView(status, tars);
  const [retryBusy, setRetryBusy] = useState<string | null>(null);
  const [closeOpen, setCloseOpen] = useState(false);
  const [closeBusy, setCloseBusy] = useState(false);
  const [closeFailed, setCloseFailed] = useState(false);

  const [employee, setEmployee] = useState<{ job: string; name: string } | null>(null);
  const [failed, setFailed] = useState(false);
  async function onRetry(key: TarsOfficialOperationKey) {
    setRetryBusy(key);
    try {
      setFailed(false);
      await resume(
        key,
        canManage &&
          key === "createRental" &&
          employee?.job === tars?.operationDetails?.[key]?.portalJobId
          ? employee?.name.trim() || undefined
          : undefined,
      );
      setEmployee(null);
    } catch {
      setFailed(true);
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
          {view.summary.configured ? null : <p className={styles.hint}>{t("notConnectedHint")}</p>}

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

          {tars?.diamondContractStatus ? (
            <div className={styles.kv}>
              <span>{t("diamondStatus")}</span>
              <b>
                {tars.diamondContractStatus === "AWAITING" ||
                tars.diamondContractStatus === "FORM" ||
                tars.diamondContractStatus === "SIGNED" ||
                tars.diamondContractStatus === "PAID" ||
                tars.diamondContractStatus === "ACTIVE" ||
                tars.diamondContractStatus === "RETOUT" ||
                tars.diamondContractStatus === "REVIEW" ||
                tars.diamondContractStatus === "CLOSED"
                  ? tStatus(tars.diamondContractStatus)
                  : tars.diamondContractStatus}
              </b>
            </div>
          ) : null}

          {tars?.externalAgreementStatus ? (
            <div className={styles.kv}>
              <span>{t("externalAgreement")}</span>
              <b>{t(`externalAgreementStatus.${tars.externalAgreementStatus}`)}</b>
            </div>
          ) : null}

          <p className={styles.hint}>{t("financialSeparateHint")}</p>

          {canOperate && tars?.closeAction?.eligible ? (
            <Button
              type="button"
              variant="primary"
              size="sm"
              data-testid="tars-close-agreement"
              onClick={() => {
                setCloseFailed(false);
                setCloseOpen(true);
              }}
            >
              {t("closeTarsAgreement")}
            </Button>
          ) : null}

          {canOperate && tars?.closeAction && !tars.closeAction.eligible ? (
            <p className={styles.meta} role="status">
              {t("closeIneligible")}{" "}
              {tars.closeAction.ineligibleReasons
                .filter((code: TarsCloseIneligibilityReason) => {
                  const returnStatus =
                    tars.operationDetails?.returnRental?.status ?? tars.operations.returnRental;
                  return !(code === "CLOSE_IN_PROGRESS" && returnStatus === "FAILED");
                })
                .map((code: TarsCloseIneligibilityReason) => t(`ineligibleReason.${code}`))
                .join(" · ")}
            </p>
          ) : null}

          <div className={styles.rows}>
            {TARS_STAFF_VISIBLE_OPERATIONS.map((key) => {
              const row = view.summary.rows.find((r) => r.key === key);
              if (!row) return null;
              const detail = tars?.operationDetails?.[key];
              const label = portalLabel(detail);
              const hint = detail?.missing?.length
                ? t("portal.fields", { fields: detail.missing.join(", ") })
                : null;
              const meta = [
                detail && detail.attempt > 0 ? t("attempt", { count: detail.attempt }) : null,
                detail?.lastErrorCode
                  ? detail.lastErrorCode === "UNKNOWN_OUTCOME"
                    ? t("unknownOutcome")
                    : t("lastErrorGeneric")
                  : null,
                hint,
              ]
                .filter(Boolean)
                .join(" · ");
              const showRetry =
                key === "createRental" &&
                canOperate &&
                detail?.portalJobId &&
                label === "input" &&
                isRetryablePortalDetail(detail.status);
              return (
                <div key={key} className={styles.rowBlock}>
                  <IntegrationStatusRow
                    label={t(`operation.${key}`)}
                    status={label ? t(`portal.${label}`) : t(`status.${row.presentation.status}`)}
                    tone={row.presentation.tone}
                    syncing={row.presentation.syncing}
                  />
                  {meta ? <p className={styles.meta}>{meta}</p> : null}
                  <div className={styles.rowActions}>
                    {failed && showRetry ? <p role="alert">{t("portal.retryFailed")}</p> : null}
                    {showRetry &&
                    canManage &&
                    key === "createRental" &&
                    detail?.missing?.includes("employeeTarsName") ? (
                      <label>
                        {t("portal.employee")}
                        <input
                          className="w-full rounded-md border px-3 py-2"
                          maxLength={120}
                          value={employee?.job === detail.portalJobId ? (employee?.name ?? "") : ""}
                          onChange={(event) =>
                            setEmployee({ job: detail.portalJobId!, name: event.target.value })
                          }
                        />
                      </label>
                    ) : null}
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
                          window.open(
                            contractTarsEvidenceUrl(detail.evidenceKey!),
                            "_blank",
                            "noopener",
                          )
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

      <Dialog
        open={closeOpen}
        onClose={() => !closeBusy && setCloseOpen(false)}
        title={t("closeTarsConfirmTitle")}
        description={t("closeTarsConfirmBody")}
        closeLabel={t("cancel")}
      >
        <div data-testid="tars-close-confirm">
        <dl className={styles.confirmFields}>
          <div>
            <dt>{t("closeConfirmContract")}</dt>
            <dd dir="ltr">{contractDetail?.contractNumber ?? "—"}</dd>
          </div>
          <div>
            <dt>{t("closeConfirmOdometer")}</dt>
            <dd dir="ltr">
              {contractDetail?.carIn?.mileageIn ?? contractDetail?.carInHandover.mileageIn ?? "—"}{" "}
              {t("closeConfirmKm")}
            </dd>
          </div>
          <div>
            <dt>{t("closeConfirmFuel")}</dt>
            <dd>
              {(() => {
                const fuel = contractDetail?.carIn?.fuelIn ?? contractDetail?.carInHandover.fuelIn;
                if (!fuel) return "—";
                const eighths = formatFuelLevelEighths(fuel);
                return eighths === "—" ? fuel : `${fuel} · ${eighths}`;
              })()}
            </dd>
          </div>
          <div>
            <dt>{t("closeConfirmReturn")}</dt>
            <dd>
              {contractDetail?.carIn?.occurredAt
                ? format.dateTime(new Date(contractDetail.carIn.occurredAt), {
                    dateStyle: "medium",
                    timeStyle: "short",
                    timeZone: "Asia/Dubai",
                  })
                : "—"}
            </dd>
          </div>
        </dl>
        {closeFailed ? (
          <p role="alert" className={styles.error}>
            {t("closeTarsFailed")}
          </p>
        ) : null}
        <div className={styles.dialogActions}>
          <Button
            type="button"
            variant="secondary"
            size="md"
            disabled={closeBusy}
            onClick={() => setCloseOpen(false)}
          >
            {t("cancel")}
          </Button>
          <Button
            type="button"
            variant="primary"
            size="md"
            loading={closeBusy}
            onClick={() => {
              void (async () => {
                setCloseBusy(true);
                setCloseFailed(false);
                try {
                  await closeTarsAgreement();
                  setCloseOpen(false);
                } catch {
                  setCloseFailed(true);
                } finally {
                  setCloseBusy(false);
                }
              })();
            }}
          >
            {t("closeTarsConfirm")}
          </Button>
        </div>
        </div>
      </Dialog>
    </section>
  );
}
