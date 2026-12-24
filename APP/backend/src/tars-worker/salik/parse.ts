export const portal = "https://customers.salik.ae";
export const login = "https://id.salik.ae";
export function approved(url:string) {
  try {
    const u = new URL(url);
    return !u.username && !u.password && [portal,login,"https://www.salik.ae"].includes(u.origin);
  } catch { return false; }
}
export function normalize(text:string) {
  return text.replace(/[٠-٩]/g,d=>String(d.charCodeAt(0)-1632))
    .replace(/[\u200e\u200f\u061c]/g,"").replace(/\s+/g," ").trim();
}
export function money(text:string) {
  const s = normalize(text).replace(/درهم|AED/gi,"").trim().replace(/٫/g,".").replace(/٬/g,",");
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(s)) throw Error("BAD_MONEY");
  const [whole,fraction=""] = s.replace(/,/g,"").split(".");
  const result = Number(whole)*100+Number(fraction.padEnd(2,"0"));
  if(!Number.isSafeInteger(result)) throw Error("BAD_MONEY");
  return result;
}

const OUTSTANDING_LABELS = [
  /إجمالي المبلغ المستحق\s*[:：]?\s*([\d٠-٩.,٫٬]+)/,
  /المبلغ المستحق(?:\s*\(درهم\))?\s*[:：]?\s*([\d٠-٩.,٫٬]+)/,
  /إجمالي\s*[:：]?\s*([\d٠-٩.,٫٬]+)/,
] as const;

/** Parse portal totals that wrap the amount in Arabic labels (strict fils). */
export function parseLabeledOutstandingTotal(text: string): number {
  const s = normalize(text);
  for (const re of OUTSTANDING_LABELS) {
    const match = s.match(re);
    if (match?.[1]) {
      try {
        return money(match[1]);
      } catch {
        throw Error("BAD_MONEY");
      }
    }
  }
  try {
    return money(s);
  } catch {
    throw Error("LABELED_TOTAL_UNPARSED");
  }
}
export function correctAccount(text:string, expected:string) {
  const ids = [...normalize(text).matchAll(/رقم الحساب\s*[:：]?\s*(\d+)/g)].map(m=>m[1]);
  return ids.length > 0 && ids.every(id=>id===expected);
}
export function pageCount(text:string) {
  const count = normalize(text).match(/العدد الإجمالي\s*[:：]?\s*([0-9,]+)/);
  if (!count) throw Error("NO_COUNT");
  return Number(count[1]!.replace(/,/g,""));
}
/** Visible total from #total-items-count (digits only, Arabic numerals normalized). */
export function parseTotalCount(text:string) {
  const digits = normalize(text).replace(/[^\d]/g, "");
  if (!digits) throw Error("NO_COUNT");
  return Number(digits);
}
export function pending(text:string) {
  const s = normalize(text);
  function field(re:RegExp) {
    const match=s.match(re)?.[1];
    if (!match) throw Error("INCOMPLETE_CARD");
    return match.trim();
  }
  const amount=money(field(/المبلغ الإجمالي\s*(?:\([^)]*\))?\s*[:：]?\s*([\d.,٫٬]+)/));
  return {
    ref:field(/رقم العملية\s*[:：]?\s*(\d+)/),
    plate:field(/بيانات اللوحة\s*[:：]?\s*([A-Za-z]{1,4}\s*\d+)/),
    emirate:field(/بيانات اللوحة\s*[:：]?\s*[A-Za-z]{1,4}\s*\d+\s+([^،, ]+)/),
    at:field(/تاريخ الرحلة\s*[:：]?\s*(\d{1,2}\s*[^\d ]+\s*\d{4})/)+" "+
       field(/وقت الرحلة\s*[:：]?\s*(\d{1,2}:\d\d:\d\d\s*[صم])/),
    place:field(/بوابة العبور\s*[:：]?\s*(.+?)(?= رقم العملية| إعادة التعبئة| المبلغ الإجمالي| رسوم التعرفة| بيانات اللوحة| وقت الرحلة| تاريخ الرحلة|$)/),
    expires:field(/إعادة التعبئة قبل\s*[:：]?\s*(\d{1,2}\s*[^\d ]+\s*\d{4}\s*\d{1,2}:\d\d:\d\d\s*[صم])/),
    amount, due:amount
  };
}

export function parseParkingDetail(details: string) {
  const s = normalize(details);
  function pick(re: RegExp) {
    return s.match(re)?.[1]?.trim();
  }
  return {
    service: pick(/الخدمة\s*[:：]?\s*(.+?)(?=\s+وقت الدخول|$)/),
    entryAt: pick(/وقت الدخول\s*[:：]?\s*(.+?)(?=\s+وقت الخروج|$)/),
    exitAt: pick(/وقت الخروج\s*[:：]?\s*(.+?)(?=\s+رقم البطاقة|$)/),
    cardNumber: pick(/رقم البطاقة\s*[:：]?\s*(\S+)/),
    ref: pick(/رقم العملية\s*[:：]?\s*(\d+)/),
    paidText: pick(/المبلغ المدفوع\s*[:：]?\s*([\d.,٫٬]+)/),
  };
}

export function tableRow(headers:string[], values:string[], details:string, parking:boolean) {
  const cells=headers.map((name,i)=>({name:normalize(name),value:normalize(values[i]??"")}));
  function get(pattern:RegExp) {
    const matches=cells.filter(c=>pattern.test(c.name));
    if(matches.length!==1 || !matches[0]?.value) throw Error("COLUMN_UNKNOWN");
    return matches[0].value;
  }
  if (parking) {
    const amountCell = cells.find(
      (c) => /^المبلغ(?:\s*\(درهم\))?$/.test(c.name) && !/مستحق/.test(c.name),
    );
    const dueCell = cells.find((c) => /^المبلغ المستحق/.test(c.name));
    if (!amountCell?.value || !dueCell?.value) throw Error("COLUMN_UNKNOWN");
    const detail = parseParkingDetail(details);
    const ref =
      cells.find((c) => /^رقم العملية$/.test(c.name))?.value ?? detail.ref;
    if (!ref) throw Error("NO_REFERENCE");
    const amount = money(amountCell.value);
    const due = money(dueCell.value);
    let paid: number;
    if (detail.paidText) paid = money(detail.paidText);
    else if (due === 0) paid = amount;
    else if (due === amount) paid = 0;
    else throw Error("INCOMPLETE_PARKING_AMOUNTS");
    return {
      ref,
      plate: get(/^اللوحة$/),
      at: get(/^التاريخ$/),
      duration: get(/^المدة$/),
      place: `${get(/^الموقع$/)} · ${get(/^المنطقة$/)}`,
      amount,
      due,
      paid,
      ...(detail.service ? { service: detail.service } : {}),
      ...(detail.entryAt ? { entryAt: detail.entryAt } : {}),
      ...(detail.exitAt ? { exitAt: detail.exitAt } : {}),
      ...(detail.cardNumber ? { cardNumber: detail.cardNumber } : {}),
    };
  }
  const ref = cells.find(c=>/^رقم (العملية|المخالفة|المعاملة|المرجع)$/.test(c.name))?.value ??
    normalize(details).match(/رقم (?:العملية|المخالفة|المعاملة|المرجع)\s*[:：]?\s*([A-Za-z0-9-]+)/)?.[1];
  if (!ref) throw Error("NO_REFERENCE");
  const base={ref,plate:get(/^(?:رقم )?اللوحة$/),at:get(/^التاريخ$|^تاريخ (المخالفة|المعاملة)$/),
    amount:money(get(/^(?:المبلغ|مبلغ المخالفة)(?:\s*\(درهم\))?$/))};
  return {...base, place:get(/^نوع المخالفة$|^الموقع$/),status:get(/^الحالة$|^حالة المخالفة$/)};
}
