"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Card } from "@/shared/components/ui/card";
import { Button } from "@/shared/components/ui/button";
import { Badge } from "@/shared/components/ui/badge";
import { EmptyState } from "@/shared/components/ui/empty-state";
import { Checkbox } from "@/shared/components/ui/checkbox";
import { Select } from "@/shared/components/ui/select";
import { DateRangePicker } from "@/shared/components/ui/date-range-picker";
import type { DateRangePickerLabels } from "@/shared/components/ui/date-range-picker";
import { DataSearch } from "@/shared/components/data-search";
import { useSalik } from "../hooks/use-salik";
import type { FeedName, SalikRecord } from "../api/salik.api";
import type { TarsSessionRow } from "../types/tars-session.types";
import {
  diagnosticStaffKey,
  feedAvailabilityOf,
  partialBannerMessageKey,
  partialSyncEvidence,
  staffSyncStatus,
  visibleDiagnostics,
} from "../salik-staff-copy";
import { parseSalikPortalInstant, salikPortalDeadlineSoon } from "../salik-portal-date";
import {
  COLUMN_KEYS,
  PAGE_SIZES,
  feedIsVerified,
  feedMetricKind,
  feedTotalLabelKeys,
  filterRows,
  mobileCardHeadlineFils,
  outstandingOf,
  pageSlice,
  sortRows,
  sumFeedTotal,
  sumOutstanding,
  uniquePlates,
  type ColumnKey,
  type PageSize,
  type PayFilter,
  type SortDir,
  type SortKey,
} from "../salik-panel-query";
import {
  DEFAULT_PREFS,
  readSalikPrefs,
  writeSalikPrefs,
  type SalikPresentationPrefs,
} from "../salik-panel-prefs";
import styles from "./salik-panel.module.css";

const feeds: FeedName[] = ["pending", "parking", "violations", "trips"];

function statusVariant(status: string): "success" | "warning" | "danger" | "neutral" {
  if (status === "OK" || status === "DRY_OK") return "success";
  if (status === "FAILED" || status === "DRY_FAILED") return "danger";
  if (status === "STALE" || status === "PARTIAL" || status === "DRY_PARTIAL" || status === "READING")
    return "warning";
  return "neutral";
}

function feedCountLabel(feed: { warning?: string; rows: SalikRecord[] } | undefined) {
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
      return <span className={styles.place}>{`${row.place} ${row.direction ?? ""}`.trim()}</span>;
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
        <span className={`${styles.nowrap} ${row.paid > 0 && outstandingOf(row) === 0 ? styles.amountPaid : ""}`}>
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
          className={`${styles.nowrap} ${salikPortalDeadlineSoon(row.expires, now) ? styles.deadlineSoon : ""}`}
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

export function SalikPanel({
  companyId,
  hideCompanyTabs = false,
  account,
  onOpenSettings,
  salikState,
}: {
  companyId?: number;
  hideCompanyTabs?: boolean;
  account?: TarsSessionRow;
  onOpenSettings?: () => void;
  salikState?: ReturnType<typeof useSalik>;
} = {}) {
  const t = useTranslations("SalikMonitor");
  const tDateRange = useTranslations("DateRangePicker");
  const locale = useLocale();
  const fallback = useSalik();
  const { rows, failed, loading, refresh } = salikState ?? fallback;
  const [company, choose] = useState<number>();
  const [source, open] = useState<FeedName>("pending");
  const [page, changePage] = useState(0);
  const [search, setSearch] = useState("");
  const [pay, setPay] = useState<PayFilter>("all");
  const [vehicle, setVehicle] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [prefs, setPrefs] = useState<SalikPresentationPrefs>(DEFAULT_PREFS);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [expanded, setExpanded] = useState<string>();
  const columnsRef = useRef<HTMLDivElement>(null);
  const selectedId = companyId ?? company;
  const current = rows.find((row) => row.companyId === selectedId) ?? (companyId ? undefined : rows[0]);

  useEffect(() => {
    setPrefs(readSalikPrefs());
  }, []);

  useEffect(() => {
    if (!columnsOpen) return;
    function onPointer(event: MouseEvent) {
      if (!columnsRef.current?.contains(event.target as Node)) setColumnsOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setColumnsOpen(false);
    }
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [columnsOpen]);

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
  const syncDay = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeZone: "Asia/Dubai",
      }),
    [locale],
  );
  const syncClock = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        timeStyle: "short",
        timeZone: "Asia/Dubai",
      }),
    [locale],
  );
  const formatIso = (value: string, formatter: Intl.DateTimeFormat) => {
    const instant = parseSalikPortalInstant(value);
    return instant == null ? value : formatter.format(new Date(instant));
  };
  const date = (value: string) => formatIso(value, dubai);
  const tableDate = (value: string) => formatIso(value, tableDubai);
  const now = Date.now();

  const dateRangeLabels: DateRangePickerLabels = {
    fieldLabel: tDateRange("fieldLabel"),
    placeholder: tDateRange("placeholder"),
    apply: tDateRange("apply"),
    clear: tDateRange("clear"),
    daysSelected: (count) => tDateRange("daysSelected", { count }),
    previousMonth: tDateRange("previousMonth"),
    nextMonth: tDateRange("nextMonth"),
    presets: {
      today: tDateRange("presets.today"),
      last7: tDateRange("presets.last7"),
      last30: tDateRange("presets.last30"),
      thisMonth: tDateRange("presets.thisMonth"),
      lastMonth: tDateRange("presets.lastMonth"),
      custom: tDateRange("presets.custom"),
    },
  };

  function persist(next: SalikPresentationPrefs) {
    setPrefs(next);
    writeSalikPrefs(next);
  }

  function resetBrowse() {
    changePage(0);
    setExpanded(undefined);
  }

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
        <EmptyState
          title={companyId ? t("companyUnavailableTitle") : t("neverTitle")}
          description={companyId ? t("companyUnavailableBody") : t("neverBody")}
        />
      </Card>
    );
  }

  const { feeds: data, balance, balanceAt } = current.snapshot;
  const feed = data[source];
  const status = staffSyncStatus(current);
  const columns = prefs.columns[source];
  const feedTimes = Object.values(data)
    .map((item) => item?.checked)
    .filter((value): value is string => Boolean(value));
  const lastSuccess = current.lastSuccessAt ?? balanceAt ?? feedTimes.sort().at(-1);
  const lastAttempt = current.attempted ?? null;
  const evidence = partialSyncEvidence(current);
  const diagnostics = visibleDiagnostics(current);
  const pendingFeed = data.pending;
  const pendingVerified = feedIsVerified(pendingFeed);
  const accountOutstanding = pendingVerified ? sumOutstanding(pendingFeed?.rows ?? []) : undefined;
  const filtered = feed
    ? sortRows(
        filterRows(feed.rows, { search, pay, vehicle, from, to }, source),
        prefs.sortKey,
        prefs.sortDir,
      )
    : [];
  const paged = pageSlice(filtered, page, prefs.pageSize);
  const filtersActive = Boolean(search || pay !== "all" || vehicle || from || to);
  const totalLabels = feedTotalLabelKeys(source);
  const filteredTotal = feed && feedIsVerified(feed) ? sumFeedTotal(source, filtered) : undefined;
  const accountFeedTotal = feed && feedIsVerified(feed) ? sumFeedTotal(source, feed.rows) : undefined;
  const plates = uniquePlates(feed?.rows ?? []);

  return (
    <Card
      className={`${styles.panel} ${prefs.density === "comfortable" ? styles.comfortable : ""}`}
      data-testid="salik-panel"
    >
      <div className={styles.header}>
        {hideCompanyTabs ? (
          <div className={styles.contextBar} data-testid="salik-context">
            <span className={styles.contextCompany}>{current.code}</span>
            <span className={styles.contextPortal}>{t("title")}</span>
            {account ? (
              <span className={styles.contextMeta}>
                {account.enabled ? t("accountEnabled") : t("accountDisabled")}
                {account.dryRun ? ` · ${t("dryRunOn")}` : ""}
              </span>
            ) : null}
          </div>
        ) : (
          <div className={styles.titleBlock}>
            <p className={styles.kicker}>{t("kicker")}</p>
            <h2 className={styles.title}>{t("title")}</h2>
          </div>
        )}
        <div className={styles.headerActions}>
          {hideCompanyTabs ? null : (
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
                    setSearch("");
                    setPay("all");
                    setVehicle("");
                    setFrom("");
                    setTo("");
                    resetBrowse();
                  }}
                >
                  <span className={styles.companyCode}>{item.code}</span>
                </button>
              ))}
            </div>
          )}
          <Button
            variant="secondary"
            size="sm"
            data-testid="salik-refresh-cache"
            title={t("refreshCachedHint")}
            onClick={() => void refresh()}
          >
            {t("refreshCached")}
          </Button>
          {onOpenSettings && !hideCompanyTabs ? (
            <Button variant="secondary" size="sm" data-testid="salik-open-settings" onClick={onOpenSettings}>
              {t("accountSettings")}
            </Button>
          ) : null}
        </div>
      </div>

      {failed ? (
        <p role="alert" data-testid="salik-error" className={`${styles.banner} ${styles.bannerDanger}`}>
          {t("errorKeep")}
        </p>
      ) : null}

      <div className={styles.overview} data-testid="salik-kpi-strip">
        <div className={styles.kpiCell}>
          <p className={styles.metricLabel}>{t("balance")}</p>
          <p className={styles.metricValue} data-testid="salik-balance">
            {balance === undefined ? "—" : format.format(balance / 100)}
          </p>
          <p className={styles.metricNote}>{t("balanceNote")}</p>
        </div>
        <div className={styles.kpiCell}>
          <p className={styles.metricLabel}>{t("pendingOutstanding")}</p>
          <p
            className={`${styles.metricValueSm} ${styles.tabular} ${
              accountOutstanding ? styles.amountDue : ""
            }`}
            data-testid="salik-outstanding"
          >
            {accountOutstanding === undefined ? "—" : format.format(accountOutstanding / 100)}
          </p>
        </div>
        <div className={styles.kpiCell}>
          <p className={styles.metricLabel}>{t("statusLabel")}</p>
          <p className={styles.statusRow} data-testid="salik-state">
            <Badge variant={statusVariant(status)}>{t("stateShort." + status)}</Badge>
          </p>
        </div>
        <div className={styles.kpiCell}>
          <p className={styles.metricLabel}>{t("lastSync")}</p>
          <p className={`${styles.metricValueSm} ${styles.tabular}`}>
            {lastSuccess ? formatIso(lastSuccess, syncDay) : "—"}
          </p>
          <p className={styles.metricNote}>
            {lastSuccess
              ? `${formatIso(lastSuccess, syncClock)} · ${t("dubaiTime")}`
              : t("noSnapshot")}
          </p>
          {lastAttempt ? (
            <p className={styles.metricNote} data-testid="salik-last-attempt">
              <span>{t("lastAttempt")} </span>
              <bdi className={styles.tabular}>{formatIso(lastAttempt, syncClock)}</bdi>
            </p>
          ) : null}
        </div>
      </div>
      {status === "PARTIAL" || status === "DRY_PARTIAL" ? (
        <div className={`${styles.banner} ${styles.bannerWarn}`} data-testid="salik-partial" role="status">
          <p className={styles.bannerText}>{t(partialBannerMessageKey(current))}</p>
          <p className={styles.metricNote}>
            {feeds
              .map((name) => `${t(name)}: ${t(`feedState.${feedAvailabilityOf(current, name)}`)}`)
              .join(" · ")}
          </p>
        </div>
      ) : null}

      {diagnostics.length ? (
        <details className={styles.diagnostics} data-testid="salik-diagnostics">
          <summary>{t("syncDetails")}</summary>
          <ul>
            {diagnostics.map((row, index) => (
              <li key={`${row.feed}-${row.stage}-${index}`}>
                {t(row.feed as FeedName)} · {t(diagnosticStaffKey(row))}
                <span className={styles.metricNote}> ({row.errorCode})</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {status === "STALE" || status === "FAILED" || status === "DRY_FAILED" ? (
        <p
          className={`${styles.banner} ${status === "STALE" ? styles.bannerWarn : styles.bannerDanger}`}
          data-testid={status === "STALE" ? "salik-stale" : "salik-failed"}
        >
          {status === "STALE" ? t("staleKeep") : t("failedKeep")}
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
              setSearch("");
              setPay("all");
              setVehicle("");
              setFrom("");
              setTo("");
              resetBrowse();
            }}
          >
            <span className={styles.feedLabel}>{t(name)}</span>
            <span className={styles.feedCount} data-testid={`salik-feed-count-${name}`}>
              {feedCountLabel(data[name])}
            </span>
            <span className={styles.feedFresh}>
              {data[name]?.checked ? tableDate(data[name]!.checked) : t(`feedState.${feedAvailabilityOf(current, name)}`)}
            </span>
          </button>
        ))}
      </div>

      {!feed ? (
        <div data-testid="salik-feed-missing">
          <EmptyState title={t("missingTitle")} description={t("missingBody")} variant="inline" />
        </div>
      ) : (
        <>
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
              <div className={styles.toolbar} data-testid="salik-txn-toolbar">
                <div className={styles.search}>
                  <DataSearch
                    appliedValue={search}
                    onSearch={(value) => {
                      setSearch(value);
                      resetBrowse();
                    }}
                    onClear={() => {
                      setSearch("");
                      resetBrowse();
                    }}
                    placeholder={t("searchPlaceholder")}
                    inputLabel={t("searchLabel")}
                    searchButtonLabel={t("searchAction")}
                    clearButtonLabel={t("searchClear")}
                    inputTestId="salik-search"
                  />
                </div>
                <details className={styles.filters}>
                  <summary>{t("filters")}</summary>
                  <div className={styles.filterGrid}>
                    <Select
                      variant="ghost"
                      size="sm"
                      aria-label={t("payFilter")}
                      value={pay}
                      onChange={(value) => {
                        setPay(value as PayFilter);
                        resetBrowse();
                      }}
                      options={[
                        { value: "all", label: t("payAll") },
                        { value: "paid", label: t("payPaid") },
                        { value: "unpaid", label: t("payUnpaid") },
                        { value: "outstanding", label: t("payOutstanding") },
                      ]}
                    />
                    <Select
                      variant="ghost"
                      size="sm"
                      aria-label={t("vehicleFilter")}
                      value={vehicle || "all"}
                      onChange={(value) => {
                        setVehicle(value === "all" ? "" : value);
                        resetBrowse();
                      }}
                      options={[
                        { value: "all", label: t("vehicleAll") },
                        ...plates.map((plate) => ({ value: plate, label: plate })),
                      ]}
                    />
                    <Select
                      variant="ghost"
                      size="sm"
                      aria-label={t("sortBy")}
                      value={`${prefs.sortKey}:${prefs.sortDir}`}
                      onChange={(value) => {
                        const [sortKey, sortDir] = value.split(":") as [SortKey, SortDir];
                        persist({ ...prefs, sortKey, sortDir });
                        resetBrowse();
                      }}
                      options={[
                        { value: "when:desc", label: t("sortNewest") },
                        { value: "when:asc", label: t("sortOldest") },
                        { value: "due:desc", label: t("sortDue") },
                        { value: "amount:desc", label: t("sortAmount") },
                        { value: "plate:asc", label: t("sortPlate") },
                      ]}
                    />
                    <Button
                      variant="secondary"
                      size="sm"
                      data-testid="salik-reset-filters"
                      onClick={() => {
                        setSearch("");
                        setPay("all");
                        setVehicle("");
                        setFrom("");
                        setTo("");
                        resetBrowse();
                      }}
                    >
                      {t("resetFilters")}
                    </Button>
                    <DateRangePicker
                      value={{ from, to }}
                      locale={locale}
                      labels={dateRangeLabels}
                      onApply={(range) => {
                        setFrom(range.from);
                        setTo(range.to);
                        resetBrowse();
                      }}
                      onClear={() => {
                        setFrom("");
                        setTo("");
                        resetBrowse();
                      }}
                    />
                  </div>
                </details>
                <div className={styles.toolbarMeta}>
                  <label className={styles.pageSize}>
                    <span>{t("density")}</span>
                    <Select
                      variant="ghost"
                      size="sm"
                      aria-label={t("density")}
                      value={prefs.density}
                      onChange={(value) => {
                        persist({
                          ...prefs,
                          density: value === "comfortable" ? "comfortable" : "compact",
                        });
                      }}
                      options={[
                        { value: "compact", label: t("densityCompact") },
                        { value: "comfortable", label: t("densityComfortable") },
                      ]}
                    />
                  </label>
                  <label className={styles.pageSize}>
                    <span>{t("rowsPerPage")}</span>
                    <div className={styles.pageSizeTrack}>
                      <input
                        type="range"
                        className={styles.pageSizeRange}
                        min={0}
                        max={PAGE_SIZES.length - 1}
                        step={1}
                        value={PAGE_SIZES.indexOf(prefs.pageSize)}
                        data-testid="salik-page-size"
                        aria-label={t("rowsPerPage")}
                        aria-valuemin={PAGE_SIZES[0]}
                        aria-valuemax={PAGE_SIZES[PAGE_SIZES.length - 1]}
                        aria-valuenow={prefs.pageSize}
                        aria-valuetext={String(prefs.pageSize)}
                        onChange={(event) => {
                          const pageSize = PAGE_SIZES[Number(event.target.value)] as PageSize;
                          persist({ ...prefs, pageSize });
                          resetBrowse();
                        }}
                        onKeyDown={(event) => {
                          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                          event.preventDefault();
                          const idx = PAGE_SIZES.indexOf(prefs.pageSize);
                          const next =
                            event.key === "ArrowRight"
                              ? Math.min(idx + 1, PAGE_SIZES.length - 1)
                              : Math.max(idx - 1, 0);
                          const pageSize = PAGE_SIZES[next] as PageSize;
                          persist({ ...prefs, pageSize });
                          resetBrowse();
                        }}
                      />
                      <div className={styles.pageSizeStops} aria-hidden>
                        {PAGE_SIZES.map((size, index) => (
                          <bdi
                            key={size}
                            className={`${styles.pageSizeStop} ${
                              size === prefs.pageSize ? styles.pageSizeActive : ""
                            }`}
                            data-stop={index}
                          >
                            {size}
                          </bdi>
                        ))}
                      </div>
                    </div>
                  </label>
                  <div className={styles.columns} ref={columnsRef}>
                    <Button
                      variant="secondary"
                      size="sm"
                      data-testid="salik-columns"
                      onClick={() => setColumnsOpen((openColumns) => !openColumns)}
                    >
                      {t("columns")}
                    </Button>
                    {columnsOpen ? (
                      <div className={styles.columnMenu} data-testid="salik-column-menu">
                        {COLUMN_KEYS.filter((key) =>
                          source === "parking"
                            ? true
                            : !["duration", "service", "entry", "exit", "card", "paid"].includes(key),
                        ).map((key) => (
                          <label key={key} className={styles.columnOption}>
                            <Checkbox
                              checked={columns.includes(key)}
                              disabled={key === "plate"}
                              onChange={() => {
                                const next = columns.includes(key)
                                  ? columns.filter((item) => item !== key)
                                  : [...columns, key];
                                persist({
                                  ...prefs,
                                  columns: { ...prefs.columns, [source]: next },
                                });
                              }}
                            />
                            {t(key)}
                          </label>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </div>
              </div>

              <div className={styles.totals} data-testid="salik-totals">
                <span>
                  {filtersActive ? t(totalLabels.filtered) : t(totalLabels.account)}{" "}
                  <strong
                    className={
                      feedMetricKind(source) === "outstanding" && filteredTotal
                        ? styles.amountDue
                        : undefined
                    }
                  >
                    {filteredTotal === undefined ? "—" : format.format(filteredTotal / 100)}
                  </strong>
                </span>
                {filtersActive ? (
                  <span>
                    {t(totalLabels.account)}{" "}
                    <strong>
                      {accountFeedTotal === undefined ? "—" : format.format(accountFeedTotal / 100)}
                    </strong>
                  </span>
                ) : null}
                {!feedIsVerified(feed) ? <span>{t("totalsIncomplete")}</span> : null}
              </div>

              {filtered.length === 0 ? (
                <div data-testid="salik-filter-empty">
                  <EmptyState title={t("filterEmptyTitle")} description={t("filterEmptyBody")} variant="inline" />
                </div>
              ) : (
                <>
                  <div className={styles.tableWrap} data-testid="salik-table">
                    <table className={styles.table}>
                      <thead>
                        <tr>
                          <th className={styles.expandCol} />
                          {columns.map((key) => (
                            <th key={key}>
                              {["when", "amount", "due", "plate", "ref"].includes(key) ? (
                                <button
                                  type="button"
                                  className={styles.sortBtn}
                                  onClick={() => {
                                    const sortKey = key as SortKey;
                                    persist({
                                      ...prefs,
                                      sortKey,
                                      sortDir:
                                        prefs.sortKey === sortKey && prefs.sortDir === "desc" ? "asc" : "desc",
                                    });
                                    resetBrowse();
                                  }}
                                >
                                  {t(key)}
                                </button>
                              ) : (
                                t(key)
                              )}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {paged.rows.map((row) => (
                          <FragmentRow
                            key={row.ref}
                            row={row}
                            columns={columns}
                            expanded={expanded === row.ref}
                            onToggle={() => setExpanded(expanded === row.ref ? undefined : row.ref)}
                            format={format}
                            date={tableDate}
                            now={now}
                            t={t}
                            source={source}
                            link={current?.financialIntegration?.links.find(
                              (item) => item.officialRef === row.ref && item.feed === source,
                            )}
                          />
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className={styles.cards}>
                    {paged.rows.map((row) => (
                      <article key={row.ref} className={styles.txn} data-testid="salik-txn-card">
                        <div className={styles.txnTop}>
                          <span className={styles.txnPlate}>
                            {row.emirate ? `${row.emirate} ` : null}
                            <bdi dir="ltr">{row.plate}</bdi>
                          </span>
                          <span
                            className={
                              feedMetricKind(source) === "charge"
                                ? mobileCardHeadlineFils(source, row) > 0
                                  ? styles.txnCharge
                                  : styles.txnChargeZero
                                : mobileCardHeadlineFils(source, row) > 0
                                  ? styles.amountDue
                                  : styles.amountPaid
                            }
                            data-testid="salik-txn-headline"
                          >
                            {format.format(mobileCardHeadlineFils(source, row) / 100)}
                          </span>
                        </div>
                        <p className={styles.txnMeta}>
                          {tableDate(row.at)} · {row.place}
                        </p>
                        {row.paid !== undefined ? (
                          <div className={styles.txnAmounts}>
                            <span>
                              {t("amount")} {format.format(row.amount / 100)}
                            </span>
                            <span>
                              {t("paid")} {format.format(row.paid / 100)}
                            </span>
                            {row.due !== undefined ? (
                              <span className={row.due > 0 ? styles.amountDue : styles.amountPaid}>
                                {t("due")} {format.format(row.due / 100)}
                              </span>
                            ) : null}
                          </div>
                        ) : null}
                        {row.expires ? (
                          <p
                            className={
                              salikPortalDeadlineSoon(row.expires, now) ? styles.deadlineSoon : styles.txnMeta
                            }
                          >
                            {t("detail")}: {tableDate(row.expires)}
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
                            {(() => {
                              const link = current?.financialIntegration?.links.find(
                                (item) => item.officialRef === row.ref && item.feed === source,
                              );
                              if (!link) return null;
                              return (
                                <div data-testid="salik-financial-link">
                                  <dt>{t("financialLink")}</dt>
                                  <dd>
                                    {t(`financialStatus.${link.status}`)}
                                    {link.contractId ? (
                                      <>
                                        {" · "}
                                        <a className={styles.financeLink} href={`../contracts?focus=${link.contractId}`}>
                                          {t("openContract")}
                                        </a>
                                      </>
                                    ) : null}
                                    {link.liabilityId ? (
                                      <>
                                        {" · "}
                                        <a className={styles.financeLink} href={`../violations?focus=${link.liabilityId}`}>
                                          {t("openLiability")}
                                        </a>
                                      </>
                                    ) : null}
                                  </dd>
                                </div>
                              );
                            })()}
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
                  <div className={styles.pager} data-testid="salik-pager">
                    <Button
                      variant="secondary"
                      size="sm"
                      data-testid="salik-prev"
                      disabled={!paged.index}
                      onClick={() => changePage(paged.index - 1)}
                    >
                      {t("previous")}
                    </Button>
                    <span data-testid="salik-range">
                      {t("range", {
                        from: filtered.length ? paged.start + 1 : 0,
                        to: paged.end,
                        total: filtered.length,
                      })}
                    </span>
                    <div className={styles.pageNums}>
                      {Array.from({ length: paged.pages }, (_, i) => i)
                        .filter(
                          (i) =>
                            i === 0 ||
                            i === paged.pages - 1 ||
                            Math.abs(i - paged.index) <= 1,
                        )
                        .map((i, idx, list) => (
                          <span key={i}>
                            {idx > 0 && list[idx - 1] !== i - 1 ? "…" : null}
                            <button
                              type="button"
                              className={`${styles.pageBtn} ${i === paged.index ? styles.pageBtnActive : ""}`}
                              onClick={() => changePage(i)}
                            >
                              {i + 1}
                            </button>
                          </span>
                        ))}
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      data-testid="salik-next"
                      disabled={paged.index + 1 === paged.pages}
                      onClick={() => changePage(paged.index + 1)}
                    >
                      {t("next")}
                    </Button>
                  </div>
                </>
              )}
            </>
          ) : null}
        </>
      )}
    </Card>
  );
}

function FragmentRow({
  row,
  columns,
  expanded,
  onToggle,
  format,
  date,
  now,
  t,
  source,
  link,
}: {
  row: SalikRecord;
  columns: ColumnKey[];
  expanded: boolean;
  onToggle: () => void;
  format: Intl.NumberFormat;
  date: (value: string) => string;
  now: number;
  t: ReturnType<typeof useTranslations>;
  source: FeedName;
  link?: {
    status: string;
    contractId: string | null;
    contractNumber: string | null;
    liabilityId: string | null;
  };
}) {
  return (
    <>
      <tr className={styles.dataRow} data-testid="salik-row">
        <td className={styles.expandCol}>
          <button type="button" className={styles.expandBtn} onClick={onToggle} aria-expanded={expanded}>
            {expanded ? "▾" : "▸"}
          </button>
        </td>
        {columns.map((key) => (
          <td key={key}>{cellValue(key, row, format, date, now)}</td>
        ))}
      </tr>
      {expanded ? (
        <tr className={styles.detailRow} data-testid="salik-row-details">
          <td colSpan={columns.length + 1}>
            <dl className={styles.detailGrid}>
              <div>
                <dt>{t("ref")}</dt>
                <dd>
                  <bdi dir="ltr">{row.ref}</bdi>
                </dd>
              </div>
              {link ? (
                <div data-testid="salik-financial-link">
                  <dt>{t("financialLink")}</dt>
                  <dd>
                    {t(`financialStatus.${link.status}`)}
                    {link.contractNumber ? (
                      <>
                        {" · "}
                        <bdi dir="ltr">{link.contractNumber}</bdi>
                      </>
                    ) : null}
                    {link.contractId ? (
                      <>
                        {" · "}
                        <a className={styles.financeLink} href={`../contracts?focus=${link.contractId}`}>{t("openContract")}</a>
                      </>
                    ) : null}
                    {link.liabilityId ? (
                      <>
                        {" · "}
                        <a className={styles.financeLink} href={`../violations?focus=${link.liabilityId}`}>{t("openLiability")}</a>
                      </>
                    ) : null}
                  </dd>
                </div>
              ) : null}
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
                  <dd>{row.status ?? (row.expires ? date(row.expires) : "—")}</dd>
                </div>
              )}
            </dl>
          </td>
        </tr>
      ) : null}
    </>
  );
}
