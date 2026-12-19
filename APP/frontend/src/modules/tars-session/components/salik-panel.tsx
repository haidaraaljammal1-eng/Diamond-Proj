"use client";
import { useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Card } from "@/shared/components/ui/card";
import { Button } from "@/shared/components/ui/button";
import { Badge } from "@/shared/components/ui/badge";
import { EmptyState } from "@/shared/components/ui/empty-state";
import { StatCard } from "@/shared/components/ui/stat-card";
import { useSalik } from "../hooks/use-salik";
import type { FeedName, SalikRecord, SalikSummary } from "../api/salik.api";
import styles from "./salik-panel.module.css";

const feeds: FeedName[] = ["pending", "parking", "violations", "trips"];
const size = 25;

const parkingColumns = [
  "plate",
  "when",
  "duration",
  "place",
  "service",
  "entry",
  "exit",
  "card",
  "amount",
  "paid",
  "due",
  "ref",
] as const;

const defaultColumns = ["plate", "when", "place", "amount", "due", "detail", "ref"] as const;

type ColumnKey = (typeof parkingColumns)[number] | (typeof defaultColumns)[number];

function outstanding(row: SalikRecord) {
  return row.due ?? row.amount;
}

function deadlineSoon(expires: string | undefined, now: number) {
  if (!expires) return false;
  const iso = Date.parse(expires);
  if (Number.isFinite(iso)) return iso - now <= 48 * 3_600_000 && iso > now;
  return /ديسمبر|January|December|2026/.test(expires);
}

function statusVariant(status: string): "success" | "warning" | "danger" | "neutral" {
  if (status === "OK" || status === "DRY_OK") return "success";
  if (status === "FAILED" || status === "DRY_FAILED") return "danger";
  if (status === "STALE" || status === "PARTIAL" || status === "READING") return "warning";
  return "neutral";
}

function feedCountLabel(feed: SalikSummary["snapshot"]["feeds"][FeedName] | undefined) {
  if (!feed) return "—";
  if (feed.warning === "UNVERIFIED") return "—";
  if (feed.warning === "COUNT_MISMATCH" && feed.rows.length === 0) return "—";
  return String(feed.rows.length);
}

function cellValue(
  key: ColumnKey,
  row: SalikRecord,
  format: Intl.NumberFormat,
  date: (value: string) => string,
  now: number,
) {
  switch (key) {
    case "plate":
      return (
        <span className={styles.nowrap}>
          {row.emirate ? `${row.emirate} ` : null}
          <bdi dir="ltr">{row.plate}</bdi>
        </span>
      );
    case "when":
      return <span className={styles.nowrap}>{date(row.at)}</span>;
    case "duration":
      return row.duration ?? "—";
    case "place":
      return (
        <span className={styles.place}>
          {`${row.place} ${row.direction ?? ""}`.trim()}
        </span>
      );
    case "service":
      return row.service ?? "—";
    case "entry":
      return row.entryAt ? <span className={styles.nowrap}>{date(row.entryAt)}</span> : "—";
    case "exit":
      return row.exitAt ? <span className={styles.nowrap}>{date(row.exitAt)}</span> : "—";
    case "card":
      return row.cardNumber ? (
        <bdi dir="ltr" className={styles.nowrap}>
          {row.cardNumber}
        </bdi>
      ) : (
        "—"
      );
    case "amount":
      return <span className={styles.nowrap}>{format.format(row.amount / 100)}</span>;
    case "paid":
      return row.paid === undefined ? (
        "—"
      ) : (
        <span
          className={`${styles.nowrap} ${
            row.paid > 0 && outstanding(row) === 0 ? styles.amountPaid : ""
          }`}
        >
          {format.format(row.paid / 100)}
        </span>
      );
    case "due":
      return row.due === undefined ? (
        "—"
      ) : (
        <span className={`${styles.nowrap} ${row.due > 0 ? styles.amountDue : styles.amountPaid}`}>
          {format.format(row.due / 100)}
        </span>
      );
    case "detail": {
      const text = row.expires ?? row.status ?? "—";
      return (
        <span
          className={`${styles.nowrap} ${
            deadlineSoon(row.expires, now) ? styles.deadlineSoon : ""
          }`}
        >
          {row.expires ? date(row.expires) : text}
        </span>
      );
    }
    case "ref":
      return (
        <bdi dir="ltr" className={styles.nowrap}>
          {row.ref}
        </bdi>
      );
    default:
      return "—";
  }
}

export function SalikPanel() {
  const t = useTranslations("SalikMonitor");
  const locale = useLocale();
  const { rows, failed, loading } = useSalik();
  const [company, choose] = useState<number>();
  const [source, open] = useState<FeedName>("pending");
  const [page, changePage] = useState(0);
  const current = rows.find((row) => row.companyId === company) ?? rows[0];
  const format = useMemo(
    () => new Intl.NumberFormat(locale, { style: "currency", currency: "AED" }),
    [locale],
  );
  const dubai = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Asia/Dubai",
      }),
    [locale],
  );
  const tableDubai = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZone: "Asia/Dubai",
      }),
    [locale],
  );
  const formatIso = (value: string, formatter: Intl.DateTimeFormat) =>
    /^\d{4}-\d\d-\d\dT/.test(value) && Number.isFinite(Date.parse(value))
      ? formatter.format(new Date(value))
      : value;
  const date = (value: string) => formatIso(value, dubai);
  const tableDate = (value: string) => formatIso(value, tableDubai);
  const now = Date.now();

  if (loading && rows.length === 0 && !failed) {
    return (
      <Card className={styles.panel} data-testid="salik-panel" aria-busy="true">
        <p className={styles.kicker}>{t("title")}</p>
        <div className={styles.skeleton} data-testid="salik-loading" />
        <p>{t("loading")}</p>
      </Card>
    );
  }

  if (failed && rows.length === 0) {
    return (
      <Card className={styles.panel} data-testid="salik-panel">
        <p role="alert" data-testid="salik-error" className={`${styles.banner} ${styles.bannerDanger}`}>
          {t("error")}
        </p>
      </Card>
    );
  }

  if (!current) {
    return (
      <Card className={styles.panel} data-testid="salik-panel">
        <EmptyState title={t("neverTitle")} description={t("neverBody")} />
      </Card>
    );
  }

  const { feeds: data, balance, balanceAt } = current.snapshot;
  const feed = data[source];
  const pages = Math.max(1, Math.ceil((feed?.rows.length ?? 0) / size));
  const index = Math.min(page, pages - 1);
  const status = current.status;
  const columns = source === "parking" ? parkingColumns : defaultColumns;
  const feedTimes = Object.values(data)
    .map((item) => item?.checked)
    .filter((value): value is string => Boolean(value));
  const lastSync = balanceAt ?? feedTimes.sort().at(-1);
  const hasSnapshot = Boolean(
    balance !== undefined || Object.values(data).some((item) => item && (item.rows.length || item.warning)),
  );
  const visibleRows = feed?.rows.slice(index * size, (index + 1) * size) ?? [];

  return (
    <Card className={styles.panel} data-testid="salik-panel">
      <div className={styles.header}>
        <div className={styles.titleBlock}>
          <p className={styles.kicker}>{t("kicker")}</p>
          <h2 className={styles.title}>{t("title")}</h2>
        </div>
        <div className={styles.companyTabs} role="tablist" aria-label={t("companyTabs")}>
          {rows.map((item) => (
            <button
              key={item.companyId}
              type="button"
              role="tab"
              aria-selected={item.companyId === current.companyId}
              data-testid={`salik-company-${item.code}`}
              className={`${styles.companyTab} ${
                item.companyId === current.companyId ? styles.companyTabActive : ""
              }`}
              onClick={() => {
                choose(item.companyId);
                changePage(0);
              }}
            >
              <span className={styles.companyCode}>{item.code}</span>
              <span className={styles.companyHint}>{t(`companyHint.${item.code}`)}</span>
            </button>
          ))}
        </div>
      </div>

      {failed ? (
        <p role="alert" data-testid="salik-error" className={`${styles.banner} ${styles.bannerDanger}`}>
          {t("errorKeep")}
        </p>
      ) : null}

      <div className={styles.summary}>
        <div className={styles.summaryCard}>
          <StatCard
            label={t("balance")}
            value={balance === undefined ? "—" : format.format(balance / 100)}
            note={t("balanceNote")}
          />
        </div>
        <div className={styles.summaryCard}>
          <StatCard
            compact
            label={t("lastSync")}
            value={lastSync ? date(lastSync) : "—"}
            note={t("dubaiTime")}
          />
        </div>
        <div className={styles.summaryCard}>
          <StatCard
            compact
            label={t("statusLabel")}
            value={
              <span className={styles.statusRow} data-testid="salik-state">
                <Badge variant={statusVariant(status)}>{t("state." + status)}</Badge>
              </span>
            }
            note={hasSnapshot ? t("snapshotKept") : t("noSnapshot")}
          />
        </div>
      </div>
      {status === "STALE" ? (
        <p className={`${styles.banner} ${styles.bannerWarn}`} data-testid="salik-stale">
          {t("staleKeep")}
        </p>
      ) : null}
      {status === "FAILED" || status === "DRY_FAILED" ? (
        <p className={`${styles.banner} ${styles.bannerDanger}`} data-testid="salik-failed">
          {t("failedKeep")}
        </p>
      ) : null}

      <div className={styles.feedTabs} role="tablist" aria-label={t("feedTabs")}>
        {feeds.map((name) => (
          <button
            key={name}
            type="button"
            role="tab"
            aria-selected={source === name}
            data-testid={`salik-feed-${name}`}
            className={`${styles.feedTab} ${source === name ? styles.feedTabActive : ""}`}
            onClick={() => {
              open(name);
              changePage(0);
            }}
          >
            <span className={styles.feedLabel}>{t(name)}</span>
            <span className={styles.feedCount}>{feedCountLabel(data[name])}</span>
          </button>
        ))}
      </div>

      {!feed ? (
        <div data-testid="salik-feed-missing">
          <EmptyState title={t("missingTitle")} description={t("missingBody")} variant="inline" />
        </div>
      ) : (
        <>
          {feed.checked !== lastSync ? (
            <p className={styles.companyHint} data-testid="salik-feed-checked">
              {t("sectionChecked")} {date(feed.checked)}
            </p>
          ) : null}
          {feed.warning === "UNVERIFIED" && (
            <p role="status" data-testid="salik-unverified" className={`${styles.banner} ${styles.bannerWarn}`}>
              {t("unverified")}
            </p>
          )}
          {feed.warning === "COUNT_MISMATCH" && (
            <p role="alert" data-testid="salik-mismatch" className={`${styles.banner} ${styles.bannerWarn}`}>
              {t("mismatch")}
            </p>
          )}
          {feed.rows.length === 0 && feed.warning === "COUNT_MISMATCH" ? (
            <div data-testid="salik-mismatch-empty">
              <EmptyState title={t("mismatchEmptyTitle")} description={t("mismatchEmptyBody")} />
            </div>
          ) : feed.rows.length === 0 && feed.warning !== "UNVERIFIED" ? (
            <div data-testid="salik-empty">
              <EmptyState title={t("empty")} description={t("emptyVerified")} />
            </div>
          ) : feed.rows.length > 0 ? (
            <>
              <div className={styles.tableWrap} data-testid="salik-table">
                <table className={`${styles.table} ${source === "parking" ? styles.tableParking : ""}`}>
                  <thead>
                    <tr>
                      {columns.map((key) => (
                        <th key={key}>{t(key)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map((row) => (
                      <tr key={row.ref}>
                        {columns.map((key) => (
                          <td key={key}>{cellValue(key, row, format, tableDate, now)}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className={styles.cards}>
                {visibleRows.map((row) => (
                  <article key={row.ref} className={styles.txn} data-testid="salik-txn-card">
                    <div className={styles.txnTop}>
                      <span className={styles.txnPlate}>
                        {row.emirate ? `${row.emirate} ` : null}
                        <bdi dir="ltr">{row.plate}</bdi>
                      </span>
                      <span className={outstanding(row) > 0 ? styles.amountDue : styles.amountPaid}>
                        {format.format(outstanding(row) / 100)}
                      </span>
                    </div>
                    <p className={styles.txnMeta}>
                      {date(row.at)} · {row.place}
                    </p>
                    <div className={styles.txnAmounts}>
                      <span>
                        {t("amount")} {format.format(row.amount / 100)}
                      </span>
                      {row.paid !== undefined ? (
                        <span>
                          {t("paid")} {format.format(row.paid / 100)}
                        </span>
                      ) : null}
                      {row.due !== undefined ? (
                        <span className={row.due > 0 ? styles.amountDue : styles.amountPaid}>
                          {t("due")} {format.format(row.due / 100)}
                        </span>
                      ) : null}
                    </div>
                    {row.expires ? (
                      <p
                        className={
                          deadlineSoon(row.expires, now) ? styles.deadlineSoon : styles.txnMeta
                        }
                      >
                        {t("detail")}: {date(row.expires)}
                      </p>
                    ) : null}
                    <details className={styles.details}>
                      <summary>{t("moreDetails")}</summary>
                      <dl className={styles.detailGrid}>
                        <div>
                          <dt>{t("ref")}</dt>
                          <dd>
                            <bdi dir="ltr">{row.ref}</bdi>
                          </dd>
                        </div>
                        {source === "parking" ? (
                          <>
                            <div>
                              <dt>{t("duration")}</dt>
                              <dd>{row.duration ?? "—"}</dd>
                            </div>
                            <div>
                              <dt>{t("service")}</dt>
                              <dd>{row.service ?? "—"}</dd>
                            </div>
                            <div>
                              <dt>{t("entry")}</dt>
                              <dd>{row.entryAt ? date(row.entryAt) : "—"}</dd>
                            </div>
                            <div>
                              <dt>{t("exit")}</dt>
                              <dd>{row.exitAt ? date(row.exitAt) : "—"}</dd>
                            </div>
                            <div>
                              <dt>{t("card")}</dt>
                              <dd>{row.cardNumber ? <bdi dir="ltr">{row.cardNumber}</bdi> : "—"}</dd>
                            </div>
                          </>
                        ) : (
                          <div>
                            <dt>{t("detail")}</dt>
                            <dd>{row.status ?? row.expires ?? "—"}</dd>
                          </div>
                        )}
                      </dl>
                    </details>
                  </article>
                ))}
              </div>
            </>
          ) : null}
          {pages > 1 && feed.rows.length > 0 ? (
            <div className={styles.pager}>
              <Button
                variant="secondary"
                size="sm"
                disabled={!index}
                onClick={() => changePage(index - 1)}
              >
                {t("previous")}
              </Button>
              <span>
                {index + 1} / {pages}
              </span>
              <Button
                variant="secondary"
                size="sm"
                disabled={index + 1 === pages}
                onClick={() => changePage(index + 1)}
              >
                {t("next")}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </Card>
  );
}
