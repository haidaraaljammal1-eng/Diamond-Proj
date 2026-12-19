"use client";
import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Card } from "@/shared/components/ui/card";
import { Button } from "@/shared/components/ui/button";
import { useSalik } from "../hooks/use-salik";
import type { FeedName } from "../api/salik.api";

const feeds: FeedName[] = ["pending", "parking", "violations", "trips"];
const size = 25;

export function SalikPanel() {
  const t = useTranslations("SalikMonitor");
  const locale = useLocale();
  const { rows, failed } = useSalik();
  const [company, choose] = useState<number>();
  const [source, open] = useState<FeedName>("pending");
  const [page, changePage] = useState(0);
  const current = rows.find(row=>row.companyId===company) ?? rows[0];
  const format = new Intl.NumberFormat(locale,{style:"currency",currency:"AED"});
  const dubai = new Intl.DateTimeFormat(locale,{dateStyle:"medium",timeStyle:"medium",timeZone:"Asia/Dubai"});
  const date = (value:string) => /^\d{4}-\d\d-\d\dT/.test(value) && Number.isFinite(Date.parse(value))
    ? dubai.format(new Date(value)) : value;
  if (failed) return <p role="alert">{t("error")}</p>;
  if (!current) return null;
  const {feeds: data, balance, balanceAt} = current.snapshot;
  const feed = data[source];
  const pages = Math.max(1,Math.ceil((feed?.rows.length ?? 0)/size));
  const index = Math.min(page,pages-1);
  const status = current.status;
  return <Card className="space-y-4 p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-semibold">{t("title")}</h2>
      <div className="flex flex-wrap gap-2">
        {rows.map(item=><Button key={item.companyId} variant={item===current?"primary":"secondary"}
          onClick={()=>{choose(item.companyId);changePage(0);}}>{item.code}</Button>)}
      </div>
    </div>
    <div className="flex flex-wrap justify-between gap-3 text-sm">
      <p>{t("balance")} <strong>{balance===undefined?"—":format.format(balance/100)}</strong> {balanceAt && date(balanceAt)}</p>
      <p role="status">{t("state."+status)}</p>
    </div>
    <div className="flex flex-wrap gap-2">
      {feeds.map(name=><Button key={name} variant={source===name?"secondaryStrong":"secondary"}
        onClick={()=>{open(name);changePage(0);}}>{t(name)} · {data[name]?.rows.length??"—"}</Button>)}
    </div>
    {!feed ? <p>{t("unverified")}</p> : <>
      <p className="text-sm">{t("checked")} {date(feed.checked)}</p>
      {feed.warning && <p role="alert" className="text-amber-700">{t("mismatch")}</p>}
      {feed.rows.length===0 ? <p>{t("empty")}</p> :
      <div className="overflow-auto">
        <table className="w-full whitespace-nowrap text-start text-sm">
          <thead><tr>{["plate","when","place","amount","due","detail","ref"].map(key=>
            <th key={key} className="p-2 text-start">{t(key)}</th>)}</tr></thead>
          <tbody>{feed.rows.slice(index*size,(index+1)*size).map(row=>
            <tr key={row.ref} className="border-t">
              <td className="p-2">{row.emirate} <bdi dir="ltr">{row.plate}</bdi></td>
              <td className="p-2">{date(row.at)}</td><td className="p-2">{row.place} {row.direction}</td>
              <td className="p-2">{format.format(row.amount/100)}</td>
              <td className="p-2">{row.due===undefined?"—":format.format(row.due/100)}</td>
              <td className="p-2">{row.expires??row.status??"—"}</td><td className="p-2"><bdi>{row.ref}</bdi></td>
            </tr>)}</tbody>
        </table>
      </div>}
      {pages>1 && <div className="flex items-center gap-3">
        <Button variant="secondary" disabled={!index} onClick={()=>changePage(index-1)}>{t("previous")}</Button>
        <span>{index+1} / {pages}</span>
        <Button variant="secondary" disabled={index+1===pages} onClick={()=>changePage(index+1)}>{t("next")}</Button>
      </div>}
    </>}
  </Card>;
}
