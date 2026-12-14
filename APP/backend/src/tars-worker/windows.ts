import {writeFile,rename} from "node:fs/promises";
import {setTimeout as sleep} from "node:timers/promises";
import {createHttpWorkerTransport, fetchJson, setServiceCredential} from "./transport/http.transport";
import {shutdownBrowserContexts} from "./browser/context-manager";
import {runEgressCheckFlow} from "./flows/egress-check.flow";

// Pre-live service entry. The full portal registry stays outside the office build.
export async function run(device:string,mode:string,key:string,file:string,signal:AbortSignal,probe:()=>Promise<void>){
  setServiceCredential(key);
  const workerId=process.env.DIAMOND_INSTANCE!;
  const transport=createHttpWorkerTransport();
  const status={device,mode,workerId,version:"1.0.0-rc.1",connectivity:"STARTING",lastHeartbeat:"",
    browser:"PENDING",region:"UNVERIFIED",session:"NO_SESSION",job:"IDLE",ok:0,failed:0,uncertain:0,
    error:"",updated:"",activity:[] as string[],memoryMB:0};
  async function save(){
    status.updated=new Date().toISOString();
    status.memoryMB=Math.round(process.memoryUsage().rss/1048576);
    status.activity=[...status.activity.slice(-15),[status.updated,status.connectivity,status.job,status.error].join(" ")];
    await writeFile(file+".tmp",JSON.stringify(status));
    await rename(file+".tmp",file);
  }
  async function demo(){
    const {job}=await transport.claim(workerId);
    if(!job || signal.aborted)return;
    if(job.kind!=="EGRESS_CHECK"||job.portal!=="TARS"||job.lockedBy!==workerId||
      !job.dedupeKey.startsWith("uae-demo:")||!/^([a-f0-9]{8}-([a-f0-9]{4}-){3}[a-f0-9]{12})$/i.test(job.id))
      throw Error();
    job.payload={portalBaseUrl:"http://127.0.0.1:18787"};
    status.job="DEMO_EGRESS";
    await save();
    const ref={jobId:job.id,attempt:job.attempt,workerId};
    try {
      if(!await transport.heartbeat(job.id,workerId)||signal.aborted)throw Error();
      const outcome=await runEgressCheckFlow(job,{transport,workerId});
      if(!await transport.heartbeat(job.id,workerId)||signal.aborted)throw Error();
      const accepted=outcome.errorCode?
        await transport.fail({...ref,errorCode:outcome.errorCode,retry:false}):
        await transport.complete({...ref,result:{ok:true,countryCode:String(outcome.result.countryCode)}});
      if(!accepted)throw Error();
      if(outcome.errorCode)status.failed++; else status.ok++;
      status.region=outcome.errorCode?"DEMO_FAILED":"DEMO_ONLY";
    } finally {status.job="IDLE";await shutdownBrowserContexts()}
  }
  let failures=0,checked=0;
  signal.addEventListener("abort",()=>void shutdownBrowserContexts(),{once:true});
  while(!signal.aborted){
    if(status.browser!=="OK"||Date.now()-checked>300000){
      try{await probe();status.browser="OK";checked=Date.now()}catch{status.browser="FAILED"}
    }
    const result=await fetchJson("/device-health",{method:"POST",idempotencyKey:crypto.randomUUID(),body:JSON.stringify({
      workerId,mode,version:status.version,browser:status.browser,ok:status.ok,failed:status.failed,uncertain:status.uncertain
    })});
    const data=(result.body as {data?:{accepted:boolean;poll:boolean}}|null)?.data;
    if(result.ok && data?.accepted===true){
      failures=0;status.connectivity="ONLINE";status.lastHeartbeat=new Date().toISOString();status.error="";
      if(mode==="DEMO"&&data.poll===true&&status.browser==="OK"&&!signal.aborted){
        try{await demo()}catch{status.error="DEMO_INTERRUPTED";status.failed++;status.browser="PENDING"}
      }
    }else{
      failures++;status.connectivity="OFFLINE";
      status.error=[401,403].includes(result.status)?"AUTH_DENIED":"API_UNAVAILABLE";
    }
    await save();
    await sleep(Math.min(30000,5000*2**Math.min(3,failures))+Math.random()*800,undefined,{signal}).catch(()=>{});
  }
  await shutdownBrowserContexts();
}
