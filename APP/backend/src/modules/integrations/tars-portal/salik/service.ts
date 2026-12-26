import { createHash, randomUUID } from "node:crypto";
import { isIP } from "node:net";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { AppError } from "src/lib/errors/app-error";
import { requireAuth } from "src/lib/context/auth-context";
import { withTransaction } from "src/lib/db/transaction";
import { acquireAdvisoryLock } from "src/lib/db/advisory-lock";
import { notificationService } from "src/modules/notification-delivery/notification.service";
import { deviceBinding } from "../routes/external/v1/tars-worker/device";
import { accessibleCompanyIdsForTars } from "../tars-portal-company-access";
import { createPortalAccountService } from "../portal-account.service";
import { portalGloballyEnabled } from "../portal-active.cache";
import { decodeTrips } from "./export";
import {
  collectDeadlineNotices,
  deadlineNoticeRef,
} from "./deadlines";
import { salikBeginAllowed, salikCatchUp } from "./slot-recovery";
import {
  dubaiDayKey,
  mergeRead,
  resolveTripRangeDays,
  slot,
  sources,
  validateRows,
  type RecordRow,
  type Snapshot,
  type Source,
} from "./read-model";
import { mapSalikErrorCode, salikFeedDiagnostic, sanitizeDiagnostics } from "./diagnostics";
import { feedAvailabilityFrom, lastSuccessAtFromSnapshot } from "./staff-projection";
import { ingestVerifiedSalikSnapshot, recoverUnfinishedSalikIngest } from "./financial-ingest";
import { attachSalikFinancialLinks } from "./financial-links";

const short=z.string().trim().min(1).max(180);
const money=z.number().int().nonnegative().max(10000000000);
const row=z.object({
  ref:short, plate:short, at:short, place:short, amount:money, due:money.optional(),
  paid:money.optional(), expires:short.optional(), emirate:short.optional(), status:short.optional(),
  category:short.optional(), country:short.optional(), direction:short.optional(),
  tax:money.optional(), net:money.optional(), posted:short.optional(), duration:short.optional(),
  service:short.optional(), entryAt:short.optional(), exitAt:short.optional(), cardNumber:short.optional(),
}).strict();
const feed=z.object({rows:z.array(row),checked:short,warning:short.optional()});
const feedAvailability = z.record(
  z.string(),
  z.enum(["available", "missing", "unverified", "warning", "failed"]),
);
export const dashboard=z.object({
  companyId:z.number(), code:short, status:short, attempted:z.string().nullable(),
  lastSuccessAt:z.string().nullable().optional(),
  snapshot:z.object({
    balance:money.optional(),balanceAt:short.optional(),
    feeds:z.object({trips:feed.optional(),pending:feed.optional(),parking:feed.optional(),violations:feed.optional()}),
    meta:z.object({
      tripsReconcileDay:short.optional(),
      diagnostics:z.array(salikFeedDiagnostic).max(24).optional(),
    }).optional(),
  }),
  feedAvailability:feedAvailability.optional(),
  financialIntegration:z.object({
    ingestEnabled:z.boolean(),
    attachEnabled:z.boolean(),
    links:z.array(z.object({
      feed:z.enum(["trips","pending","parking"]),
      officialRef:short,
      status:z.enum([
        "linked_contract","customer_liability","awaiting_reconciliation","collected",
        "needs_attention","free_crossing","outside_period","integration_disabled",
      ]),
      contractId:z.string().nullable(),
      contractNumber:z.string().nullable(),
      liabilityId:z.string().nullable(),
    })),
  }).optional(),
});
export const owner=z.object({workerId:short}).strict();
export const permit=z.object({id:z.string().uuid(), account:short, companyId:z.number().int(),
  username:z.string(),password:z.string(),tripRangeDays:z.union([z.literal(7),z.literal(30)]),
  catchUp:z.boolean().optional()});
const batch=z.array(row).max(1500);
export const result=owner.extend({id:z.string().uuid(),account:z.string().regex(/^\d{1,32}$/),
  failed:z.boolean().optional(),balance:money.optional(),file:z.string().max(6990510).optional(),
  count:z.number().int().nonnegative().optional(),tripRangeDays:z.union([z.literal(7),z.literal(30)]).optional(),
  pending:batch.optional(), parking:batch.optional(),violations:batch.optional(),
  violationsUnverified:z.literal(true).optional(),
  diagnostics:z.array(salikFeedDiagnostic).max(24).optional()}).strict();

const grants=z.array(z.object({
  device:z.string().uuid(), prefix:short, companyId:z.number().int().positive(),
  code:z.enum(["ELITE","UNIQUE"]), account:z.string().regex(/^\d{1,32}$/),
  ip:z.string().refine(v=>isIP(v)>0),expires:z.string().datetime()
}).strict()).max(2);

export function readGrant(request:FastifyRequest) {
  if(process.env.SALIK_READ_ENABLED!=="true" || !portalGloballyEnabled()) return null;
  const device=deviceBinding(request);
  if(device.mode!=="LIVE_READ_ONLY") return null;
  try {
    const list=grants.parse(JSON.parse(process.env.SALIK_READ_GRANTS??"[]"));
    for(const field of ["account","code","companyId"] as const)
      if(new Set(list.map(g=>g[field])).size!==list.length) return null;
    const now=Date.now();
    const g=list.find(v=>v.code===slot(now).company);
    // Separate time-bound SALIK-only authority. Never infer this from a TARS grant.
    if(!g || !device.salikCompanies?.includes(g.companyId) || g.device!==device.device || g.prefix!==device.prefix || request.ip!==g.ip ||
       Date.parse(g.expires)<=now+240000) return null;
    const key=createHash("sha256").update(g.companyId+":"+g.account).digest("hex");
    return {...g,key,worker:device.workerId};
  } catch { return null; }
}

function bound(req:FastifyRequest,workerId:string) {
  const grant=readGrant(req);
  if(!grant || grant.worker!==workerId) throw AppError.forbidden();
  return grant;
}

export async function begin(app:FastifyInstance, req:FastifyRequest, worker:string) {
  const g=bound(req,worker);
  await recoverUnfinishedSalikIngest(app);
  return withTransaction(app.prisma,async tx=>{
    await acquireAdvisoryLock(tx,"salik.read","office");
    const now=new Date();
    const {hour,company}=slot(+now);
    if(company!==g.code || Date.parse(g.expires)<=+now+480000 || (+now % 3600000)>3360000) return null;
    const account=await tx.tarsPortalAccount.findFirst({where:{portal:"SALIK",enabled:true,
      companyId:g.companyId,company:{isActive:true,code:g.code}},include:{salikRead:{select:{slot:true,grantKey:true,status:true,expiresAt:true,snapshot:true}}}});
    const read=account?.salikRead;
    const slotBlocked=!salikBeginAllowed(read,hour,+now);
    if(!account || slotBlocked || (account.leaseExpiresAt && account.leaseExpiresAt>now))
      return null;
    if(account.salikRead && account.salikRead.grantKey!==g.key) throw AppError.forbidden();
    const credentials=await createPortalAccountService(tx).getCredentials(g.companyId,"SALIK");
    if(!credentials) return null;
    const id=randomUUID();
    const expiresAt=new Date(+now+230000);
    const lease=await tx.tarsPortalAccount.updateMany({
      where:{id:account.id,enabled:true,OR:[{leaseExpiresAt:null},{leaseExpiresAt:{lte:now}}]},
      data:{leaseOwner:worker,leaseExpiresAt:expiresAt}
    });
    if(!lease.count) return null;
    const prior=(account.salikRead?.snapshot ?? {feeds:{}}) as unknown as Snapshot;
    const tripRangeDays=resolveTripRangeDays(prior);
    const data={slot:hour,worker,runId:id,expiresAt,status:"READING",grantKey:g.key,dryRun:account.dryRun};
    await tx.salikAccountRead.upsert({where:{accountId:account.id},
      create:{accountId:account.id,snapshot:{feeds:{}},...data},update:data});
    const catchUp=salikCatchUp(read,hour);
    return {id,companyId:g.companyId,account:g.account,tripRangeDays,catchUp,...credentials};
  });
}

function deadlineAlertParts(notices: ReturnType<typeof collectDeadlineNotices>) {
  const byThreshold = { "48h": 0, "24h": 0 } as Record<"48h" | "24h", number>;
  for (const n of notices) byThreshold[n.threshold]++;
  const parts: string[] = [];
  if (byThreshold["48h"]) parts.push(`تنبيه ٤٨ ساعة ${byThreshold["48h"]}`);
  if (byThreshold["24h"]) parts.push(`تنبيه ٢٤ ساعة ${byThreshold["24h"]}`);
  return parts.join("، ");
}

type Result=z.infer<typeof result>;
type Diag = z.infer<typeof salikFeedDiagnostic>;
type PrepareOutcome={snapshot:Snapshot; diagnostics:Diag[]};


function pushDiag(out: PrepareOutcome, row: Diag) {
  out.diagnostics.push(row);
}

async function prepare(body:Result,now:Date): Promise<PrepareOutcome> {
  const checked=now.toISOString();
  const fresh:Snapshot={feeds:{}};
  const outcome: PrepareOutcome = { snapshot: fresh, diagnostics: sanitizeDiagnostics(body.diagnostics) };
  if(body.failed) return outcome;
  if(body.balance!==undefined) {fresh.balance=body.balance; fresh.balanceAt=checked;}
  if(body.file && body.count!==undefined) {
    const decodeStart = Date.now();
    try {
      const report=await decodeTrips(Buffer.from(body.file,"base64"),body.account);
      const day=dubaiDayKey(+now);
      const span=(Date.parse(report.end)-Date.parse(report.start))/86400000;
      const rangeDays=body.tripRangeDays??7;
      const spanOk=rangeDays===30 ? span>=29 && span<=31 : span>=6 && span<=7;
      if(report.end!==day || !spanOk) throw Error("INCORRECT_RANGE");
      const mismatch=report.rows.length!==body.count;
      fresh.feeds.trips={rows:report.rows,checked,
        ...(mismatch ? {warning:"COUNT_MISMATCH"} : {})};
      if (rangeDays===30 && !mismatch) {
        fresh.meta={...(fresh.meta ?? {}), tripsReconcileDay:day};
      }
      pushDiag(outcome, {
        feed: "trips",
        stage: "decode",
        errorCode: mismatch ? "COUNT_MISMATCH" : "OK",
        durationMs: Date.now() - decodeStart,
        matchedRowCount: body.count,
        extractedRowCount: report.rows.length,
        exportReceived: true,
        exportDecoded: true,
        validationResult: mismatch ? "mismatch" : "ok",
      });
    } catch (error) {
      if (error instanceof Error && error.message==="WRONG_COMPANY") throw error;
      pushDiag(outcome, {
        feed: "trips",
        stage: "decode",
        errorCode: mapSalikErrorCode(error),
        durationMs: Date.now() - decodeStart,
        matchedRowCount: body.count,
        exportReceived: true,
        exportDecoded: false,
        validationResult: "rejected",
      });
    }
  } else if (body.count !== undefined || body.file) {
    pushDiag(outcome, {
      feed: "trips",
      stage: "validate",
      errorCode: "EXTRACTION_FAILED",
      exportReceived: Boolean(body.file),
      exportDecoded: false,
      validationResult: "rejected",
    });
  }
  if(body.violationsUnverified) fresh.feeds.violations={rows:[],checked,warning:"UNVERIFIED"};
  for(const name of ["pending","parking","violations"] as const) {
    const rows=body[name];
    if(!rows) continue;
    if(name==="violations" && body.violationsUnverified) continue;
    try { validateRows(rows); } catch {
      pushDiag(outcome, { feed: name, stage: "validate", errorCode: "VALIDATION_REJECTED", validationResult: "rejected" });
      continue;
    }
    if(name==="parking" && rows.some(r=>r.due===undefined || (r.paid!==undefined && r.paid+r.due!==r.amount))) {
      pushDiag(outcome, { feed: "parking", stage: "validate", errorCode: "VALIDATION_REJECTED", validationResult: "rejected" });
      continue;
    }
    if(name==="pending" && rows.some(r=>r.due!==r.amount || !r.expires)) {
      pushDiag(outcome, { feed: "pending", stage: "validate", errorCode: "VALIDATION_REJECTED", validationResult: "rejected" });
      continue;
    }
    fresh.feeds[name]={rows,checked};
    pushDiag(outcome, { feed: name, stage: "validate", errorCode: "OK", extractedRowCount: rows.length, validationResult: "ok" });
  }
  const mergedDiag = sanitizeDiagnostics([...outcome.diagnostics]);
  if (mergedDiag.length) {
    fresh.meta = { ...(fresh.meta ?? {}), diagnostics: mergedDiag };
  }
  return outcome;
}

export async function finish(app:FastifyInstance,req:FastifyRequest,body:Result) {
  const g=bound(req,body.workerId);
  const scope={runId:body.id,grantKey:g.key,worker:g.worker,status:"READING",
    account:{companyId:g.companyId,portal:"SALIK" as const,enabled:true,leaseOwner:g.worker}};
  if(g.account!==body.account || !await app.prisma.salikAccountRead.findFirst({
    where:{...scope,expiresAt:{gt:new Date()}},select:{accountId:true}
  })) throw AppError.forbidden();
  let prepared: PrepareOutcome;
  try { prepared=await prepare(body,new Date()); }
  catch { prepared={ snapshot:{feeds:{}}, diagnostics: [] }; }
  const fresh = prepared.snapshot;
  const summary=await withTransaction(app.prisma,async tx=>{
    await acquireAdvisoryLock(tx,"salik.read","office");
    const now=new Date();
    const current=await tx.salikAccountRead.findFirst({where:{...scope,expiresAt:{gt:now}},
      include:{account:true}});
    if(!current || bound(req,body.workerId).key!==g.key) throw AppError.forbidden();
    const prior=current.snapshot as unknown as Snapshot;
    const merged=mergeRead(prior,fresh);
    const failed=Object.keys(fresh.feeds).length===0 && fresh.balance===undefined;
    const complete=sources.every(k=>fresh.feeds[k]&&!fresh.feeds[k]?.warning) && fresh.balance!==undefined;
    const dry=current.dryRun;
    const status=(dry?"DRY_":"")+(failed?"FAILED":complete?"OK":"PARTIAL");
    const released=await tx.tarsPortalAccount.updateMany({where:{id:current.accountId,enabled:true,
      leaseOwner:g.worker,leaseExpiresAt:{gt:now},dryRun:dry},data:{leaseOwner:null,leaseExpiresAt:null}});
    if(!released.count) throw AppError.forbidden();
    if (!dry && !failed) {
      merged.meta = { ...(merged.meta ?? {}), lastSuccessAt: now.toISOString() };
    }
    await tx.salikAccountRead.update({where:{accountId:current.accountId},
      data:{status,...(dry||failed?{}:{snapshot:merged as unknown as Prisma.InputJsonValue})}});
    const counts:Partial<Record<Source,number>>={};
    let deadlineMessage="";
    if(!dry && !failed) {
      for(const source of ["pending","violations","parking"] as const) {
        const entries=fresh.feeds[source]?.rows.filter(r=>source==="violations"||(r.due??r.amount)>0);
        if(!entries?.length) continue;
        const {count}=await tx.salikNoticeKey.createMany({skipDuplicates:true,
          data:entries.map(r=>({accountId:current.accountId,source,reference:r.ref}))});
        if(prior.feeds[source] && count) counts[source]=count;
      }
      const pendingRows=(merged.feeds.pending?.rows ?? []) as RecordRow[];
      const deadlineNotices=collectDeadlineNotices(pendingRows,+now);
      if (deadlineNotices.length) {
        const {count}=await tx.salikNoticeKey.createMany({skipDuplicates:true,
          data:deadlineNotices.map(n=>({accountId:current.accountId,source:"pending",
            reference:deadlineNoticeRef(n.threshold,n.ref)}))});
        if (count) deadlineMessage=deadlineAlertParts(deadlineNotices);
      }
    }
    return {status,counts,deadlineMessage,diagnostics: prepared.diagnostics,
      ingest:{accountId:current.accountId,companyId:current.account.companyId,dryRun:dry,failed}};
  });
  if (!summary.ingest.dryRun && !summary.ingest.failed) {
    await ingestVerifiedSalikSnapshot(app, {
      accountId: summary.ingest.accountId,
      companyId: summary.ingest.companyId,
      grantAccount: g.account,
      bodyAccount: body.account,
      runId: body.id,
      dryRun: summary.ingest.dryRun,
      failed: summary.ingest.failed,
      fresh,
    });
  }
  const labels={pending:"رحلات غير مدفوعة",violations:"مخالفات",parking:"مواقف مستحقة"};
  const parts=(Object.keys(labels) as Array<keyof typeof labels>)
    .filter(k=>summary.counts[k]).map(k=>labels[k]+" "+summary.counts[k]);
  if(summary.deadlineMessage) parts.push(summary.deadlineMessage);
  const message=parts.join("، ");
  if(message) await notificationService.send({title:"سالك "+g.code,message,inAppDedupeKey:"salik-read:"+body.id});
  else if(summary.deadlineMessage) await notificationService.send({
    title:"سالك "+g.code,message:summary.deadlineMessage,
    inAppDedupeKey:"salik-deadline:"+body.id,
  });
  return { status: summary.status, diagnostics: sanitizeDiagnostics(summary.diagnostics) };
}
export async function list(app:FastifyInstance,req:FastifyRequest) {
  const companies=await app.prisma.operatingCompany.findMany({
    where:{isActive:true,code:{in:["ELITE","UNIQUE"]}},select:{id:true,code:true},orderBy:{code:"asc"}});
  const permitted=accessibleCompanyIdsForTars(requireAuth(req),companies.map(c=>c.id));
  const reads=await app.prisma.salikAccountRead.findMany({
    where:{account:{companyId:{in:permitted},portal:"SALIK"}},
    include:{account:{select:{companyId:true}}}});
  const viewer=requireAuth(req);
  return Promise.all(companies.filter(c=>permitted.includes(c.id)).map(async c=>{
    const row=reads.find(r=>r.account.companyId===c.id);
    const status=!row?"NEVER":
        row.status==="READING" && row.expiresAt<=new Date()?"FAILED":
        row.updatedAt.getTime()<Date.now()-3*3600000?"STALE":row.status;
    const snapshot=(row?.snapshot??{feeds:{}}) as Snapshot;
    const financialIntegration=await attachSalikFinancialLinks(app,viewer,c.id,snapshot);
    return dashboard.parse({companyId:c.id,code:c.code,
      attempted:row?.updatedAt.toISOString()??null,
      lastSuccessAt:row ? lastSuccessAtFromSnapshot(snapshot) : null,
      status,
      snapshot,
      feedAvailability:feedAvailabilityFrom(snapshot,status),
      financialIntegration});
  }));
}
