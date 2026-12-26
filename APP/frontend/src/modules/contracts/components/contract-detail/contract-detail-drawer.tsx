"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { usePermissions } from "@/modules/auth";
import { VIOLATIONS_READ_PERMISSION } from "@/modules/road-liabilities/road-liabilities.permissions";
import type { DateTimeFormatOptions } from "use-intl";
import { Button } from "@/shared/components/ui/button";
import { Dialog } from "@/shared/components/ui/dialog";
import { Drawer } from "@/shared/components/ui/drawer";
import { Icon } from "@/shared/components/ui/icon/icon";
import { CompanyIdentity } from "@/shared/components/company-identity";
import { StripePaymentActions } from "@/modules/payments/components/stripe-payment-actions";
import { useStripeCheckout } from "@/modules/payments/hooks/use-stripe-checkout";
import { startPostCloseReceivablePayment } from "@/modules/payments/api/payments.api";
import { useContract } from "../../hooks/use-contract";
import { ContractStatusChip } from "../contract-status/contract-status";
import { ContractTimeline } from "../contract-timeline/contract-timeline";
import { ContractInspectionImage } from "../contract-inspection-image/contract-inspection-image";
import { ContractManualRegistration } from "../contract-manual-registration/contract-manual-registration";
import { ContractTarsStatus } from "../contract-tars/contract-tars-status";
import { ContractTarsInlineStatus } from "../contract-tars/contract-tars-inline-status";
import { resolveContractsErrorMessage } from "../../utils/resolve-contracts-error";
import { formatRentalDuration } from "../../utils/format-rental-duration";
import { formatFilsAsAed } from "@/shared/utils/fils-money";
import { contractPaymentMethodLabel } from "../../utils/contract-payment-method";
import {
  renewalCollectionState,
  renewalHistoryLabelKey,
  renewalStoredDuration,
  canCancelElectronicRenewal,
} from "../../utils/renewal-history";
import { RenewalDateRange } from "./renewal-date-range";
import { RenewalDetailDialog } from "./renewal-detail-dialog";
import { createIdempotencyKey } from "../../utils/contract-link";
import type { ContractDetailDto } from "../../types/contract.types";
import {
  ReconciliationCustodySection,
  ReconciliationFinancialSummary,
} from "../../forms/reconcile/reconciliation-sections";
import { reconciliationSettlementSummary } from "../../utils/reconciliation.utils";
import { ReconciliationImagePairsSection } from "../../forms/reconcile/reconciliation-images";
import { DeferredRoadChargeDialog } from "../deferred-road-charge/deferred-road-charge-dialog";
import { ContractRoadLiabilityFinanceSection } from "../contract-road-liability-finance/contract-road-liability-finance";
import styles from "./contract-detail-drawer.module.css";

const CONTRACT_SUMMARY_DATETIME: DateTimeFormatOptions = {
  dateStyle: "medium",
  timeStyle: "short",
};

function contractDetailDisplayStartAt(detail: ContractDetailDto): string | null {
  return detail.carOutHandover.actualHandoverAt ?? detail.startAt;
}

function reviewSettlementAmountDue(detail: ContractDetailDto): number {
  const charges = detail.reconciliation?.finalAmount ?? 0;
  if (detail.status !== "REVIEW") return charges;
  return (
    charges +
    detail.renewals
      .filter((row) => row.collectable)
      .reduce((sum, row) => sum + row.additionalAmount * 100, 0)
  );
}

export interface ContractDetailDrawerProps {
  contractId: string | null;
  onClose: () => void;
  onGenerateRentalLink: (id: string) => void;
  onCarOut: (id: string) => void;
  onCarIn: (id: string) => void;
  onReturnLink: (id: string) => void;
  onRenew: (id: string) => void;
  onReconcile: (id: string) => void;
  onCloseContract: (id: string) => void;
}

function Kv({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null;
  return (
    <div className={styles.kv}>
      <span>{label}</span>
      <b>{value}</b>
    </div>
  );
}

export function ContractDetailDrawer({
  contractId,
  onClose,
  onGenerateRentalLink,
  onCarOut,
  onCarIn,
  onReturnLink,
  onRenew,
  onReconcile,
  onCloseContract,
}: ContractDetailDrawerProps) {
  const t = useTranslations("Contracts");
  const td = useTranslations("Contracts.duration");
  const tPay = useTranslations("Payments");
  const format = useFormatter();
  const locale = useLocale();
  const router = useRouter();
  const { hasPermission } = usePermissions();
  const checkout = useStripeCheckout();
  const [providerAvailable, setProviderAvailable] = useState(true);
  const [postCloseCheckoutReceivableId, setPostCloseCheckoutReceivableId] = useState<
    string | null
  >(null);
  const [collectRenewalId, setCollectRenewalId] = useState<string | null>(null);
  const [cancelRenewalId, setCancelRenewalId] = useState<string | null>(null);
  const [deferredChargeOpen, setDeferredChargeOpen] = useState(false);
  const [renewalDetailId, setRenewalDetailId] = useState<string | null>(null);
  const collectKeyRef = useRef(createIdempotencyKey());
  const {
    detail: loadedDetail,
    detailStatus,
    detailError,
    actions,
    loadContract,
    settleRenewalCash,
    cancelElectronicRenewal,
    renewPending,
    permissions,
  } = useContract();
  // The shared store retains the previous detail while a new contract loads.
  // Do not expose its reference or actions in the newly opened drawer.
  const detail = loadedDetail?.id === contractId ? loadedDetail : null;

  useEffect(() => {
    if (contractId) void loadContract(contractId);
  }, [contractId, loadContract]);

  useEffect(() => {
    setPostCloseCheckoutReceivableId(null);
  }, [contractId]);

  const errorMessage = resolveContractsErrorMessage(t, detailError);
  const money = (value: number, currency: string) =>
    `${format.number(value)} ${currency}`;
  const carOutAngleLabel = (angle: string) =>
    t(`carOut.angle.${angle}`);

  const collectRenewal =
    collectRenewalId && detail
      ? detail.renewals.find((row) => row.id === collectRenewalId) ?? null
      : null;
  const cancelRenewal =
    cancelRenewalId && detail
      ? detail.renewals.find((row) => row.id === cancelRenewalId) ?? null
      : null;

  return (
    <>
    <Drawer
      open={contractId != null}
      onClose={onClose}
      title={t("detail.title")}
      closeLabel={t("detail.close")}
      heading={detail?.contractNumber}
    >
      {detailStatus === "loading" || (contractId && !detail && !detailError) ? (
        <p className={styles.muted}>{t("detail.loading")}</p>
      ) : null}

      {errorMessage ? (
        <p className={styles.error} role="alert">{errorMessage}</p>
      ) : null}

      {detail ? (
        <div className={styles.root} data-testid="contract-detail">
          {detail.renterDataEditedAt ? (
            <div
              className={styles.renterEditedBanner}
              role="status"
              data-testid="contract-renter-edited-warning"
            >
              <Icon name="mdi:alert-circle-outline" size={20} aria-hidden />
              <p>{t("detail.renterDataEditedWarning")}</p>
            </div>
          ) : null}
          <div className={styles.summary}>
            <div className={styles.summaryHead}>
              <ContractStatusChip status={detail.status} />
              <CompanyIdentity company={detail.company} />
            </div>
            <Kv label={t("table.customer")} value={detail.customer?.name} />
            {detail.customer?.mobile ? (
              <Kv label={t("detail.mobile")} value={detail.customer.mobile} />
            ) : null}
            <Kv label={t("table.vehicle")} value={detail.vehicle.displayName} />
            {detail.vehicle.plateNumber ? (
              <Kv label={t("detail.plate")} value={detail.vehicle.plateNumber} />
            ) : null}
            <Kv
              label={t("detail.rentalDuration")}
              value={formatRentalDuration(
                { durationValue: detail.durationValue, durationUnit: detail.durationUnit },
                (key, values) => td(key, values),
              )}
            />
            <Kv
              label={t("detail.amount")}
              value={money(detail.agreedAmount, detail.currency)}
            />
            {contractDetailDisplayStartAt(detail) ? (
              <Kv
                label={t("detail.start")}
                value={format.dateTime(
                  new Date(contractDetailDisplayStartAt(detail)!),
                  CONTRACT_SUMMARY_DATETIME,
                )}
              />
            ) : null}
            {detail.endAt ? (
              <Kv
                label={t("detail.end")}
                value={format.dateTime(new Date(detail.endAt), CONTRACT_SUMMARY_DATETIME)}
              />
            ) : null}
          </div>

          {detail.payment ? (
            <section className={styles.section}>
              <p className={styles.sectionTitle}>{t("detail.payment")}</p>
              <Kv
                label={t("detail.paidAmount")}
                value={money(detail.payment.amount, detail.payment.currency)}
              />
              <Kv
                label={t("detail.method")}
                value={contractPaymentMethodLabel(detail.payment.method, t)}
              />
              {detail.payment.savedCardAuthorizationState === "incomplete" ? (
                <p className={styles.muted} role="status">
                  {t("detail.savedCardAuthorizationWarning")}
                </p>
              ) : null}
            </section>
          ) : null}

          {detail.carOut ? (
            <section className={styles.section}>
              <p className={styles.sectionTitle}>{t("detail.carOut")}</p>
              {detail.carOutHandover.actualHandoverAt ? (
                <Kv label={t("carOut.actualHandover")} value={format.dateTime(new Date(detail.carOutHandover.actualHandoverAt), { dateStyle: "medium", timeStyle: "short" })} />
              ) : null}
              <Kv label={t("carOut.mileage")} value={format.number(detail.carOut.mileageOut)} />
              <Kv label={t("carOut.fuel")} value={detail.carOut.fuelOut} />
              {detail.carOut.damageOut.length ? <Kv label={t("carOut.damage")} value={detail.carOut.damageOut.map((mark) => `${mark.zone} · ${mark.type}`).join(", ")} /> : null}
              <Kv label={t("carOut.signatureSaved")} value={detail.carOut.hirerSignatureAttachmentId ? t("carOut.signatureSaved") : t("carOut.signatureMissing")} />
              {detail.carOut.photos.length > 0 ? (
                <div className={styles.photos}>
                  {detail.carOut.photos.map((photo) => (
                    <ContractInspectionImage
                      key={photo.id}
                      path={photo.url}
                      alt={carOutAngleLabel(photo.angle)}
                      className={styles.photo}
                    />
                  ))}
                </div>
              ) : null}
            </section>
          ) : null}

          {detail.carIn ? (
            <section className={styles.section} data-testid="contract-custody">
              <p className={styles.sectionTitle}>{t("detail.carIn")}</p>
              <p className={styles.custody}>{t("detail.carInReturned")}</p>
              <p className={styles.custodyMuted}>{t("detail.custodyEnded")}</p>
              <Kv label={t("carOut.mileage")} value={format.number(detail.carIn.mileageIn)} />
              <Kv label={t("carOut.fuel")} value={detail.carIn.fuelIn} />
              {detail.carIn.photos.length > 0 ? (
                <div className={styles.photos}>
                  {detail.carIn.photos.map((photo) => (
                    <ContractInspectionImage
                      key={photo.id}
                      path={photo.url}
                      alt={photo.angle}
                      className={styles.photo}
                    />
                  ))}
                </div>
              ) : null}
              <ContractTarsInlineStatus
                contractId={detail.id}
                operation="returnRental"
                className={styles.inlineIntegration}
              />
            </section>
          ) : null}

          <ContractRoadLiabilityFinanceSection
            finance={detail.roadLiabilityFinance}
            onOpenLiability={
              hasPermission(VIOLATIONS_READ_PERMISSION)
                ? (id) => {
                    onClose();
                    router.push(`/${locale}/violations?focus=${id}`);
                  }
                : undefined
            }
          />

          {detail.roadLiabilitySignals?.hasSalikGpsSignal ? (
            <section className={styles.gpsFlag} data-testid="contract-gps-salik-flag">
              <p className={styles.gpsTitle}>{t("detail.gpsSalikTitle")}</p>
              {detail.roadLiabilitySignals.unconfirmedSalikGpsSignalCount > 0 ? (
                <>
                  <p className={styles.gpsBody}>{t("detail.gpsSalikBody")}</p>
                  {detail.status === "CLOSED" ? (
                    <p className={styles.gpsBody}>{t("detail.gpsSalikClosed")}</p>
                  ) : null}
                </>
              ) : null}
            </section>
          ) : null}

          {detail.postCloseReceivables && detail.postCloseReceivables.count > 0 ? (
            <section className={styles.section} data-testid="contract-post-close">
              <p className={styles.sectionTitle}>{t("detail.postClose")}</p>
              <div className={styles.postCloseList}>
                {detail.postCloseReceivables.items.map((item) => {
                  const isActivePostCloseCheckout =
                    postCloseCheckoutReceivableId === item.id;
                  const itemCheckoutUrl = isActivePostCloseCheckout
                    ? checkout.lastCheckoutUrl
                    : null;

                  return (
                  <div key={item.id} className={styles.postCloseItem}>
                  <div className={styles.kv}>
                    <span>
                      {item.roadLiabilityType === "SALIK_TOLL"
                        ? t("reconcile.type.SALIK")
                        : item.roadLiabilityType === "SALIK_PARKING"
                          ? t("reconcile.type.SALIK_PARKING")
                          : item.roadLiabilityType === "SALIK_VIOLATION"
                            ? t("reconcile.salikViolation")
                            : t("reconcile.type.VIOLATION")}
                      {" · "}
                      {item.status === "SETTLED" ? tPay("collected") : t("detail.postCloseOpen")}
                    </span>
                    <b dir="ltr">{formatFilsAsAed(item.amount)}</b>
                  </div>
                  {item.status === "OPEN" ? (
                    <StripePaymentActions
                      providerAvailable={providerAvailable}
                      settled={false}
                      amountDue={item.amount}
                      currency={item.currency}
                      pending={checkout.pending && isActivePostCloseCheckout}
                      checkoutUrl={itemCheckoutUrl}
                      onCreateLink={() => {
                        if (!detail) return;
                        setPostCloseCheckoutReceivableId(item.id);
                        void checkout
                          .runCheckout(() =>
                            startPostCloseReceivablePayment(detail.id, item.id),
                          )
                          .then((result) => {
                            setProviderAvailable(result.providerAvailable);
                            void loadContract(detail.id);
                          })
                          .catch(() => {
                            setProviderAvailable(false);
                            setPostCloseCheckoutReceivableId(null);
                          });
                      }}
                      onCopyLink={() => void checkout.copyCheckoutLink(itemCheckoutUrl)}
                      onOpenLink={() => checkout.openCheckoutInNewTab(itemCheckoutUrl)}
                    />
                  ) : null}
                  </div>
                  );
                })}
              </div>
            </section>
          ) : null}

          {detail.status === "REVIEW" && detail.reconciliation ? (
            <section className={styles.section} data-testid="contract-review-reconciliation">
              <p className={styles.sectionTitle}>{t("finalReconciliation.title")}</p>
              <p className={styles.muted}>{t("finalReconciliation.openDialogHint")}</p>
              <Kv
                label={t("finalReconciliation.finalAmountDue")}
                value={formatFilsAsAed(reviewSettlementAmountDue(detail))}
              />
            </section>
          ) : null}

          {detail.finalReconciliation ? (
            <section className={styles.section} data-testid="contract-final-reconciliation">
              <p className={styles.sectionTitle}>{t("finalReconciliation.title")}</p>
              <ReconciliationImagePairsSection pairs={detail.finalReconciliation.imagePairs} />
              <ReconciliationCustodySection custody={detail.finalReconciliation.custody} />
              <ReconciliationFinancialSummary
                data={reconciliationSettlementSummary(detail.finalReconciliation)}
                currency={detail.currency}
              />
              {detail.finalReconciliation.finalizedAt ? (
                <Kv
                  label={t("finalReconciliation.finalizedAt")}
                  value={format.dateTime(new Date(detail.finalReconciliation.finalizedAt), {
                    dateStyle: "medium",
                    timeStyle: "short",
                  })}
                />
              ) : null}
              {detail.finalReconciliation.finalizedBy ? (
                <Kv label={t("finalReconciliation.finalizedBy")} value={detail.finalReconciliation.finalizedBy.name} />
              ) : null}
              {detail.finalReconciliation.settlement.method ? (
                <Kv
                  label={t("detail.method")}
                  value={
                    detail.finalReconciliation.settlement.method === "CASH"
                      ? t("payment.method.CASH")
                      : detail.finalReconciliation.settlement.method === "CARD"
                        ? t("payment.method.CARD")
                        : detail.finalReconciliation.settlement.method
                  }
                />
              ) : null}
            </section>
          ) : null}

          {detail.reconciliation && !detail.finalReconciliation && detail.status !== "REVIEW" ? (
            <section className={styles.section}>
              <p className={styles.sectionTitle}>{t("detail.reconciliation")}</p>
              <Kv
                label={t("reconcile.charges")}
                value={formatFilsAsAed(detail.reconciliation.chargesTotal)}
              />
              <Kv
                label={t("reconcile.final")}
                value={formatFilsAsAed(detail.reconciliation.finalAmount)}
              />
            </section>
          ) : null}

          {detail.renewals.length > 0 ? (
            <section className={styles.section} data-testid="renewal-history">
              <p className={styles.sectionTitle}>{t("detail.renewals")}</p>
              <ol className={styles.renewalList}>
                {detail.renewals.map((renewal) => {
                  const state = renewalCollectionState(renewal);
                  const stamp = renewal.approvedAt ?? renewal.createdAt;
                  const dateLabel = renewal.extensionApplied
                    ? t("detail.renewalDatesApplied")
                    : t("detail.renewalDatesPlanned");
                  return (
                    <li key={renewal.id} className={styles.renewalItem} data-renewal-state={state}>
                      <p className={styles.renewalMeta}>
                        {format.dateTime(new Date(stamp), { dateStyle: "medium", timeStyle: "short" })}
                        {" · "}
                        {t(renewalHistoryLabelKey(state))}
                        {renewal.paymentMethod
                          ? ` · ${contractPaymentMethodLabel(renewal.paymentMethod, t as never)}`
                          : null}
                      </p>
                      <p className={styles.muted}>
                        {dateLabel}: <RenewalDateRange renewal={renewal} />
                      </p>
                      <p className={styles.muted}>
                        +{formatRentalDuration(renewalStoredDuration(renewal), td)}
                        {" · "}
                        {money(renewal.additionalAmount, detail.currency)}
                      </p>
                      {state === "OFFICE_UNPAID" && detail.status !== "REVIEW" ? (
                        <p className={styles.renewalDue}>
                          {t("detail.renewalAmountDue", {
                            amount: money(renewal.additionalAmount, detail.currency),
                          })}
                        </p>
                      ) : null}
                      <div className={styles.renewalActionsRow}>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          className={styles.renewalBtnDetails}
                          data-testid={`renewal-detail-${renewal.id}`}
                          onClick={() => setRenewalDetailId(renewal.id)}
                        >
                          {t("detail.renewalViewDetails")}
                        </Button>
                        {state === "OFFICE_UNPAID" && detail.status !== "REVIEW" ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="secondaryStrong"
                            className={styles.renewalBtnCollect}
                            data-testid={`renewal-collect-${renewal.id}`}
                            onClick={() => setCollectRenewalId(renewal.id)}
                          >
                            {t("detail.renewalCollect")}
                          </Button>
                        ) : null}
                        {canCancelElectronicRenewal(state) && permissions.canRenew ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            className={styles.renewalBtnCancel}
                            disabled={renewPending}
                            data-testid={`renewal-cancel-${renewal.id}`}
                            onClick={() => setCancelRenewalId(renewal.id)}
                          >
                            {t("detail.renewalCancel")}
                          </Button>
                        ) : null}
                      </div>
                      {state === "OFFICE_UNPAID" && detail.status === "REVIEW" ? (
                        <p className={styles.muted}>{t("finalReconciliation.autoIncludedInSettlement")}</p>
                      ) : null}
                    </li>
                  );
                })}
              </ol>
            </section>
          ) : null}

          {detail.deferredReconciliationCharges?.length > 0 ? (
            <section className={styles.section} data-testid="deferred-reconciliation-charges">
              <p className={styles.sectionTitle}>{t("detail.deferredReconciliationCharges")}</p>
              <ol className={styles.renewalList}>
                {detail.deferredReconciliationCharges.map((charge) => (
                  <li key={charge.id} className={styles.renewalItem}>
                    <p className={styles.renewalMeta}>
                      {format.dateTime(new Date(charge.createdAt), {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                      {" · "}
                      {charge.type === "SALIK_TOLL"
                        ? t("reconcile.type.SALIK")
                        : charge.type === "SALIK_PARKING"
                          ? t("reconcile.type.SALIK_PARKING")
                          : charge.type === "SALIK_VIOLATION"
                            ? t("reconcile.salikViolation")
                            : t("reconcile.type.VIOLATION")}
                    </p>
                    <p className={styles.muted}>
                      {t("detail.deferredReconciliationReference")}:{" "}
                      <span dir="ltr">{charge.referenceNumber}</span>
                    </p>
                    <p className={styles.muted}>{formatFilsAsAed(charge.amount)}</p>
                    <p className={styles.renewalDue}>{t("detail.deferredReconciliationSettlementNote")}</p>
                  </li>
                ))}
              </ol>
            </section>
          ) : null}

          <section className={styles.section}>
            <p className={styles.sectionTitle}>{t("timeline.title")}</p>
            <ContractTimeline status={detail.status} />
          </section>

          {detail.carOutHandover.status === "COMPLETED" ? (
            <ContractManualRegistration key={detail.id} contractId={detail.id}
              contractNumber={detail.contractNumber} companyName={detail.company.displayName} />
          ) : null}
          <ContractTarsStatus contractId={detail.id} />

          {actions ? (
            <div className={styles.actions}>
              {actions.showGenerateRentalLink ? (
                <Button type="button" size="sm" onClick={() => onGenerateRentalLink(detail.id)}>
                  {t("actions.rentalLink")}
                </Button>
              ) : null}
              {actions.showCarOut ? (
                <Button type="button" size="sm" onClick={() => onCarOut(detail.id)}>
                  {t("actions.carOut")}
                </Button>
              ) : null}
              {actions.showGenerateReturnLink ? (
                <Button type="button" size="sm" onClick={() => onReturnLink(detail.id)}>
                  {t("actions.returnLink")}
                </Button>
              ) : null}
              {actions.showCarIn ? (
                <Button type="button" size="sm" onClick={() => onCarIn(detail.id)}>
                  {t("actions.carIn")}
                </Button>
              ) : null}
              {actions.showReturnWaiting ? (
                <p className={styles.muted}>{t("actions.returnWaiting")}</p>
              ) : null}
              {actions.showRenew ? (
                <Button type="button" variant="secondary" size="sm" onClick={() => onRenew(detail.id)}>
                  {t("actions.renew")}
                </Button>
              ) : null}
              {actions.showRegisterDeferredRoadCharge ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  data-testid="contract-register-deferred-charge"
                  onClick={() => setDeferredChargeOpen(true)}
                >
                  {detail.status === "CLOSED"
                    ? t("actions.registerDeferredChargeClosed")
                    : t("actions.registerDeferredCharge")}
                </Button>
              ) : null}
              {actions.showReconcile ? (
                <Button type="button" size="sm" onClick={() => onReconcile(detail.id)}>
                  {t("actions.reconcile")}
                </Button>
              ) : null}
              {detail.reconciliation &&
              reviewSettlementAmountDue(detail) > 0 &&
              !detail.reconciliation.settled ? (
                <p className={styles.muted}>{tPay("closeBlocked")}</p>
              ) : null}
              {actions.showClose ? (
                <Button type="button" size="sm" onClick={() => onCloseContract(detail.id)}>
                  {t("actions.close")}
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </Drawer>
    <Dialog
      open={collectRenewal != null}
      onClose={() => setCollectRenewalId(null)}
      title={t("detail.renewalCollectTitle")}
      description={t("detail.renewalCollectBody")}
      closeLabel={t("common.cancel")}
    >
      {collectRenewal && detail ? (
        <div className={styles.renewalCollectDialog}>
          <RenewalDateRange renewal={collectRenewal} />
          <p className={styles.muted}>
            +{formatRentalDuration(renewalStoredDuration(collectRenewal), td)}
          </p>
          <p>
            <b>{money(collectRenewal.additionalAmount, detail.currency)}</b>
          </p>
          <p className={styles.muted}>{t("detail.renewalCollectMethod")}</p>
          <Button
            type="button"
            size="md"
            loading={renewPending}
            onClick={() =>
              void settleRenewalCash(detail.id, collectRenewal.id, collectKeyRef.current).then(
                (ok) => {
                  if (ok) setCollectRenewalId(null);
                },
              )
            }
          >
            {t("detail.renewalCollectConfirm")}
          </Button>
        </div>
      ) : null}
    </Dialog>
    <Dialog
      open={cancelRenewal != null}
      onClose={() => {
        if (!renewPending) setCancelRenewalId(null);
      }}
      title={t("detail.renewalCancelTitle")}
      description={t("detail.renewalCancelBody")}
      closeLabel={t("common.cancel")}
    >
      {cancelRenewal && detail ? (
        <div className={styles.renewalCollectDialog}>
          <RenewalDateRange renewal={cancelRenewal} />
          <p className={styles.muted}>
            {t(renewalHistoryLabelKey(renewalCollectionState(cancelRenewal)))}
          </p>
          <div className={styles.renewalCancelActions}>
            <Button
              type="button"
              variant="secondary"
              size="md"
              disabled={renewPending}
              onClick={() => setCancelRenewalId(null)}
            >
              {t("common.cancel")}
            </Button>
            <Button
              type="button"
              size="md"
              loading={renewPending}
              data-testid="renewal-cancel-confirm"
              onClick={() =>
                void cancelElectronicRenewal(detail.id, cancelRenewal.id).then((ok) => {
                  if (ok) setCancelRenewalId(null);
                })
              }
            >
              {t("detail.renewalCancelConfirm")}
            </Button>
          </div>
        </div>
      ) : null}
    </Dialog>
    <DeferredRoadChargeDialog
      open={deferredChargeOpen}
      contract={detail}
      onClose={() => setDeferredChargeOpen(false)}
      onSuccess={() => {
        if (detail) void loadContract(detail.id);
      }}
    />
    <RenewalDetailDialog
      detail={detail}
      renewalId={renewalDetailId}
      onClose={() => setRenewalDetailId(null)}
    />
    </>
  );
}
