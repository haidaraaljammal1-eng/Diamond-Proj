import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { approved, correctAccount, login, money, normalize, pageCount, pending, portal, tableRow } from "./parse";
import type { RecordRow } from "../../modules/integrations/tars-portal/salik/read-model";

export type ReadPermit = { id:string; account:string; companyId:number; username:string; password:string };
export type Observation = {
  balance?:number; file?:string; count?:number;
  pending?:RecordRow[]; parking?:RecordRow[]; violations?:RecordRow[];
};
const contexts = new Map<number,{account:string; ctx:BrowserContext}>();
let browser: Browser | undefined;
export async function shutdownSalik() {
  contexts.clear();
  const current = browser;
  browser=undefined;
  await current?.close().catch(()=>{});
}

async function isolated(permit:ReadPermit) {
  const prior=contexts.get(permit.companyId);
  if (prior?.account===permit.account) return prior.ctx;
  await prior?.ctx.close();
  if (!browser) {
    browser=await chromium.launch({headless:true});
    const owner=browser;
    owner.once("disconnected",()=>{ if (browser===owner) { browser=undefined; contexts.clear(); } });
  }
  const ctx=await browser.newContext({locale:"ar-AE",timezoneId:"Asia/Dubai",serviceWorkers:"block"});
  ctx.setDefaultTimeout(7500);
  await ctx.routeWebSocket("**/*", socket=>socket.close());
  await ctx.route("**/*", async route=>{
    const req=route.request();
    if (!approved(req.url()) || !["GET","HEAD","POST"].includes(req.method())) return route.abort();
    // Never follow a redirect inside route.fetch. Each hop must match the pinned hosts.
    try {
      const response=await route.fetch({maxRedirects:0, timeout:12000});
      try {
        const to=response.headers().location;
        if (to && response.status()>=300 && response.status()<400 &&
            !approved(new URL(to,req.url()).href)) return await route.abort();
        await route.fulfill({response});
      } finally { await response.dispose(); }
    } catch { await route.abort().catch(()=>{}); }
  });
  const state={account:permit.account,ctx};
  contexts.set(permit.companyId,state);
  ctx.once("close",()=>{if(contexts.get(permit.companyId)===state) contexts.delete(permit.companyId);});
  return ctx;
}

async function checked(page:Page, account:string) {
  await page.getByText(/رقم الحساب/).first().waitFor();
  if (new URL(page.url()).origin!==portal ||
      !correctAccount(await page.locator("body").innerText(),account)) throw Error("ACCOUNT_MISMATCH");
}

async function visit(page:Page,path:string) {
  const response=await page.goto(portal+"/ar/account/"+path,{waitUntil:"domcontentloaded",timeout:18000});
  if (response && !response.ok()) throw Error("PAGE_FAILED");
}
async function authenticate(page:Page,p:ReadPermit) {
  await visit(page,"dashboard");
  await page.locator('input[type=password]:visible').or(page.getByText(/رقم الحساب/)).first().waitFor();
  if (new URL(page.url()).origin===login) {
    if (!new URL(page.url()).pathname.startsWith("/core/web/login") ||
       await page.locator('iframe[src*="captcha" i],input[autocomplete="one-time-code"]').count()) throw Error("STAFF_NEEDED");
    const pass=page.locator('input[type="password"]:visible');
    const form=pass.locator("xpath=ancestor::form[1]");
    if (new URL((await form.getAttribute("action"))||page.url(),page.url()).origin!==login)
      throw Error("BAD_LOGIN_FORM");
    await form.locator('input[type=text]:visible,input[type=email]:visible,input[autocomplete=username]:visible').fill(p.username);
    await pass.fill(p.password);
    await form.getByRole("button",{name:/الدخول باستخدام حساب سالك/}).click();
    await page.waitForURL(u=>u.origin===portal,{timeout:16000});
  }
  await checked(page,p.account);
}

async function applyFilter(page:Page) {
  await page.getByText("تصنيف",{exact:true}).filter({visible:true}).click();
  await page.waitForLoadState("networkidle",{timeout:8000});
}
async function trips(page:Page,account:string) {
  await visit(page,"trips#list");
  await checked(page,account);
  // Only accept the all-vehicle/all-types report. Backend cross-checks its date range and footer.
  const select=page.locator("select:visible").filter({has:page.locator("option").filter({hasText:/[7٧]\s*أيام|أسبوع/})});
  const option=select.locator("option").filter({hasText:/[7٧]\s*أيام|أسبوع/}).first();
  const label=await option.innerText();
  await select.selectOption({label});
  await applyFilter(page);
  await page.getByText(/العدد الإجمالي/).first().waitFor();
  const count=pageCount(await page.locator("body").innerText());
  const [download]=await Promise.all([
    page.waitForEvent("download",{timeout:20000}),
    page.getByText("Excel",{exact:true}).filter({visible:true}).click(),
  ]);
  try {
    if(!approved(download.url())) throw Error("UNEXPECTED_DOWNLOAD");
    const stream=await download.createReadStream();
    const chunks:Buffer[]=[];
    let size=0;
    for await(const b of stream) {
      size+=b.length;
      if(size>5242880) throw Error("EXPORT_SIZE");
      chunks.push(b);
    }
    return {count,file:Buffer.concat(chunks).toString("base64")};
  } finally { await download.delete().catch(()=>{}); }
}

async function pendingCards(page:Page,account:string) {
  await visit(page,"trips#pending");
  await checked(page,account);
  await page.getByText(/لقد قمت بعبور|لا توجد رحلات غير مدفوعة/).first().waitFor();
  const text=normalize(await page.locator("body").innerText());
  const count=text.match(/لقد قمت بعبور\s*(\d+)/)?.[1];
  if (!count && !text.includes("لا توجد رحلات غير مدفوعة")) throw Error("NO_COUNT");
  const expected=Number(count??0);
  if (!expected) return [];
  const labels=page.getByText("رقم العملية",{exact:true}).filter({visible:true});
  await labels.nth(expected-1).waitFor();
  if (await labels.count()!==expected) throw Error("INCOMPLETE");
  const items=await labels.evaluateAll(nodes=>nodes.map(el=>{
    type Node = { innerText?: string; textContent?: string | null; parentElement?: Node | null };
    const text=(n:Node)=>n.innerText??n.textContent??"";
    let p:Node|null=el as Node;
    while (p && !["بوابة العبور","بيانات اللوحة","إعادة التعبئة قبل","المبلغ الإجمالي","وقت الرحلة"]
      .every(word=>text(p!).includes(word))) p=p.parentElement??null;
    if(!p || text(p).split("رقم العملية").length!==2) throw Error("CARD_LAYOUT");
    return text(p);
  }));
  return items.map(pending);
}

async function other(page:Page,account:string,parking:boolean) {
  await visit(page,parking?"trips#parking":"violations#list");
  await checked(page,account);
  if (!parking) {
    // No plate filter. Do not treat blank screens as evidence of zero violations.
    await applyFilter(page);
  } else {
    const interval=page.locator("select:visible").filter({has:page.locator("option").filter({hasText:/[7٧]\s*أيام|أسبوع/})});
    if (await interval.count()!==1) throw Error("PARKING_RANGE_UNKNOWN");
    await interval.selectOption({label: await interval.locator("option").filter({hasText:/[7٧]\s*أيام|أسبوع/}).first().innerText()});
    await applyFilter(page);
  }
  const table=page.locator("table:visible").filter({hasText:parking?/المبلغ المستحق/:/مخالفة|المخالفات/});
  const empty=page.getByText(parking?/لا توجد معاملات غير مرورية/:/لا توجد مخالفات|لا يوجد مخالفات/).filter({visible:true});
  await table.or(empty).first().waitFor();
  if (await empty.count() && !await table.count()) return [];
  if (await page.locator('[rel=next]:visible,.pagination:visible,[aria-busy=true]:visible').count())
    throw Error("VERIFY_PAGES");
  const headers=await table.locator("thead th").allInnerTexts();
  const entries=table.locator("tbody tr").filter({has:page.locator("td:nth-child(4)")});
  const items:RecordRow[]=[];
  const total=await entries.count();
  if (!total || total>500) throw Error("CHECK_TABLE");
  for(let i=0;i<total;i++) {
    const row=entries.nth(i);
    const values=await row.locator("td").allInnerTexts();
    const plus=row.getByText("+",{exact:true});
    if(await plus.count()===1) await plus.click();
    const detail=await row.evaluate(el=>{
      type Node = { innerText?: string; textContent?: string | null; nextElementSibling?: Node | null;
        querySelector?: (s: string) => Node | null };
      const text=(n:Node)=>n.innerText??n.textContent??"";
      const node=el as Node;
      const next=node.nextElementSibling??null;
      const cell=next?.querySelector?.("td[colspan]");
      return text(node)+" "+(cell?text(cell):"");
    });
    items.push(tableRow(headers,values,detail,parking));
  }
  return items;
}

export async function readSalik(p:ReadPermit,signal:AbortSignal):Promise<Observation> {
  const ctx=await isolated(p);
  const page=await ctx.newPage();
  const stop=()=>void ctx.close().catch(()=>{});
  const timer=setTimeout(stop,165000);
  signal.addEventListener("abort",stop,{once:true});
  try {
    if(signal.aborted) throw Error("ABORTED");
    await authenticate(page,p);
    const result:Observation={};
    const dashboard=normalize(await page.locator("body").innerText());
    const amount=dashboard.match(/([\d.,٫٬]+)\s*درهم\s*الرصيد الحالي/) ??
      dashboard.match(/درهم\s*([\d.,٫٬]+)\s*الرصيد الحالي/);
    if(amount) result.balance=money(amount[1]!);
    for(const source of ["pending","parking","violations","trips"] as const) {
      if(signal.aborted || page.isClosed()) throw Error("ABORTED");
      try {
        if(source==="trips") Object.assign(result,await trips(page,p.account));
        else if(source==="pending") result.pending=await pendingCards(page,p.account);
        else result[source]=await other(page,p.account,source==="parking");
        await checked(page,p.account);
      } catch {
        // A lost session or identity mismatch invalidates the entire batch.
        await checked(page,p.account);
        if(source==="trips") { delete result.file; delete result.count; }
        else delete result[source];
      }
    }
    return result;
  } catch {
    stop();
    throw Error("SALIK_READ_FAILED");
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort",stop);
    await page.close().catch(()=>{});
  }
}
