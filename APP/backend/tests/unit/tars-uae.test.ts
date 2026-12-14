import {test} from "node:test";
import assert from "node:assert/strict";
import {getCompanyPortalContext, shutdownBrowserContexts} from "src/tars-worker/browser/context-manager";
import {armExternalMutation} from "src/modules/integrations/tars-portal/portal-external-mutation";
import type {TarsPortalJob} from "@prisma/client";
import {fetchJson} from "src/tars-worker/transport/http.transport";

test("no missing or duplicate intent acknowledgment",async()=>{
 const job={id:"test",payload:{}} as TarsPortalJob;
 const ctx={workerId:"synthetic",transport:{}};
 await assert.rejects(armExternalMutation(ctx,job,"CREATE",null));
 let count=0;
 const armed={...ctx,transport:{recordSubmissionIntent:async()=>{count++}}};
 assert.equal(await armExternalMutation(armed,job,"CREATE",null),"ARMED");
 assert.equal(await armExternalMutation(armed,job,"CREATE",null),"UNKNOWN_OUTCOME");
 assert.equal(count,1);
});

test("insecure API endpoint is rejected before fetch",async()=>{
 process.env.TARS_WORKER_API_KEY="test";
 process.env.TARS_WORKER_API_URL="http://example.invalid";
 const original=globalThis.fetch;
 let called=false;
 try{
  globalThis.fetch=async()=>{called=true;return new Response()};
  assert.equal((await fetchJson("/claim",{})).ok,false);
  assert.equal(called,false);
 }finally{globalThis.fetch=original}
});

test("company contexts isolate cookies and recover from browser loss",async()=>{
 try{
  const open=(companyId:number)=>getCompanyPortalContext({companyId,portal:"TARS"});
  const one=await open(1), two=await open(2);
  await one.addCookies([{name:"synthetic",value:"1",url:"https://example.invalid"}]);
  assert.equal((await two.cookies()).length,0);
  await one.browser()!.close();
  const next=await open(1);
  assert.notEqual(next,one);
  assert.equal((await next.cookies()).length,0);
 }finally{await shutdownBrowserContexts()}
});
