"use client";
import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Card } from "@/shared/components/ui/card";
import { Button } from "@/shared/components/ui/button";
import { useSalik } from "../hooks/use-salik";
import type { FeedName, SalikRecord } from "../api/salik.api";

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

function cellValue(
  key: (typeof parkingColumns)[number] | (typeof defaultColumns)[number],
  row: SalikRecord,
  format: Intl.NumberFormat,
  date: (value: string) => string,
) {
  switch (key) {
    case "plate":
      return (
        <>
          {row.emirate} <bdi dir="ltr">{row.plate}</bdi>
        </>
      );
    case "when":
      return date(row.at);
    case "duration":
      return row.duration ?? "—";
    case "place":
      return `${row.place} ${row.direction ?? ""}`.trim();
    case "service":
      return row.service ?? "—";
    case "entry":
      return row.entryAt ? date(row.entryAt) : "—";
    case "exit":
      return row.exitAt ? date(row.exitAt) : "—";
    case "card":
      return row.cardNumber ?? "—";
    case "amount":
      return format.format(row.amount / 100);
    case "paid":
      return row.paid === undefined ? "—" : format.format(row.paid / 100);
    case "due":
      return row.due === undefined ? "—" : format.format(row.due / 100);
    case "detail":
      return row.expires ?? row.status ?? "—";
    case "ref":
      return <bdi>{row.ref}</bdi>;
    default:
      return "—";
  }
}

export function SalikPanel() {
  const t = useTranslations("SalikMonitor");
  const locale = useLocale();
  const { rows, failed } = useSalik();
  const [company, choose] = useState<number>();
  const [source, open] = useState<FeedName>("pending");
  const [page, changePage] = useState(0);
  const current = rows.find((row) => row.companyId === company) ?? rows[0];
  const format = new Intl.NumberFormat(locale, { style: "currency", currency: "AED" });
  const dubai = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "medium",
    timeZone: "Asia/Dubai",
  });
  const date = (value: string) =>
    /^\d{4}-\d\d-\d\dT/.test(value) && Number.isFinite(Date.parse(value))
      ? dubai.format(new Date(value))
      : value;
  if (failed)
    return (
      <Card className="p-4" data-testid="salik-panel">
        <p role="alert" data-testid="salik-error">
          {t("error")}
        </p>
      </Card>
    );
  if (!current) return null;
  const { feeds: data, balance, balanceAt } = current.snapshot;
  const feed = data[source];
  const pages = Math.max(1, Math.ceil((feed?.rows.length ?? 0) / size));
  const index = Math.min(page, pages - 1);
  const status = current.status;
  const columns = source === "parking" ? parkingColumns : defaultColumns;
  return (
    <Card className="space-y-4 p-4" data-testid="salik-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{t("title")}</h2>
        <div className="flex flex-wrap gap-2">
          {rows.map((item) => (
            <Button
              key={item.companyId}
              data-testid={`salik-company-${item.code}`}
              variant={item === current ? "primary" : "secondary"}
              onClick={() => {
                choose(item.companyId);
                changePage(0);
              }}
            >
              {item.code}
            </Button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap justify-between gap-3 text-sm">
        <p>
          {t("balance")}{" "}
          <strong>{balance === undefined ? "—" : format.format(balance / 100)}</strong>{" "}
          {balanceAt && date(balanceAt)}
        </p>
        <p role="status" data-testid="salik-state">
          {t("state." + status)}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {feeds.map((name) => (
          <Button
            key={name}
            data-testid={`salik-feed-${name}`}
            variant={source === name ? "secondaryStrong" : "secondary"}
            onClick={() => {
              open(name);
              changePage(0);
            }}
          >
            {t(name)} · {data[name]?.rows.length ?? "—"}
          </Button>
        ))}
      </div>
      {!feed ? (
        <p data-testid="salik-feed-missing">{t("empty")}</p>
      ) : (
        <>
          <p className="text-sm" data-testid="salik-feed-checked">
            {t("checked")} {date(feed.checked)}
          </p>
          {feed.warning === "UNVERIFIED" && (
            <p role="status" data-testid="salik-unverified" className="text-amber-700">
              {t("unverified")}
            </p>
          )}
          {feed.warning === "COUNT_MISMATCH" && (
            <p role="alert" data-testid="salik-mismatch" className="text-amber-700">
              {t("mismatch")}
            </p>
          )}
          {feed.rows.length === 0 && feed.warning !== "UNVERIFIED" ? (
            <p data-testid="salik-empty">{t("empty")}</p>
          ) : feed.rows.length > 0 ? (
            <div className="overflow-auto">
              <table className="w-full whitespace-nowrap text-start text-sm">
                <thead>
                  <tr>
                    {columns.map((key) => (
                      <th key={key} className="p-2 text-start">
                        {t(key)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {feed.rows.slice(index * size, (index + 1) * size).map((row) => (
                    <tr key={row.ref} className="border-t">
                      {columns.map((key) => (
                        <td key={key} className="p-2">
                          {cellValue(key, row, format, date)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {pages > 1 && (
            <div className="flex items-center gap-3">
              <Button variant="secondary" disabled={!index} onClick={() => changePage(index - 1)}>
                {t("previous")}
              </Button>
              <span>
                {index + 1} / {pages}
              </span>
              <Button
                variant="secondary"
                disabled={index + 1 === pages}
                onClick={() => changePage(index + 1)}
              >
                {t("next")}
              </Button>
            </div>
          )}
        </>
      )}
    </Card>
  );
}