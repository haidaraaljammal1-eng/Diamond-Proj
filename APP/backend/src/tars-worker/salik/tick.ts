import { fetchJson } from "../transport/http.transport";
import { readSalik, type ReadPermit, type Observation } from "./browser";

export async function pollSalik(workerId:string,signal:AbortSignal) {
  const res=await fetchJson("/salik/begin",{method:"POST",idempotencyKey:crypto.randomUUID(),
    body:JSON.stringify({workerId})});
  if(!res.ok) throw Error("SALIK_UNAVAILABLE");
  const task=(res.body as {data?:ReadPermit})?.data;
  if(!task || signal.aborted) return;
  let observation:Observation|{failed:true};
  try { observation=await readSalik(task,signal); }
  catch { observation={failed:true}; }
  if(signal.aborted) return;
  const ack=await fetchJson("/salik/finish",{method:"POST",idempotencyKey:task.id,
    body:JSON.stringify({workerId,id:task.id,account:task.account,...observation})});
  if(!ack.ok || (ack.body as {data?:{status?:string}})?.data?.status?.includes("FAILED"))
    throw Error("SALIK_READ_FAILED");
}
