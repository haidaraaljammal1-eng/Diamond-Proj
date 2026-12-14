import type { FastifyRequest, FastifyInstance } from "fastify";
import { z } from "zod";
import { AppError } from "src/lib/errors/app-error";
import { ErrorCode } from "src/constants/error-codes";
import { portalGloballyEnabled } from "src/modules/integrations/tars-portal/portal-active.cache";
import { parseEvidenceKeyJobId } from "./evidence-key";

const mode = z.enum(["DEMO","DISCOVERY","LIVE_READ_ONLY"]);
const binding = z.object({prefix:z.string().min(5),device:z.string().uuid(),company:z.number().int().positive(),mode}).strict();
const instance = z.string().regex(/^[a-f0-9-]{36}\.[a-f0-9-]{36}$/);
export const report = z.object({workerId:instance,mode,version:z.literal("1.0.0-rc.1"),browser:z.enum(["OK","FAILED"]),
  ok:z.number().int().nonnegative(),failed:z.number().int().nonnegative(),uncertain:z.number().int().nonnegative()}).strict();

function reject():never{
  throw new AppError({code:ErrorCode.FORBIDDEN,message:"Worker policy denied"});
}
export function devicePolicy(request:FastifyRequest){
  const token=request.headers.authorization?.match(/^Bearer ([^. ]+)\.[^ ]+$/i);
  const id=instance.safeParse(request.headers["x-diamond-instance"]);
  let raw:unknown;
  try {raw=JSON.parse(process.env.TARS_UAE_DEVICES??"[]")}catch{reject()}
  const list=z.array(binding).safeParse(raw);
  if(!token || !id.success || !list.success) reject();
  const matches=list.data.filter(d=>d.prefix===token[1]);
  const d=matches[0];
  if(!d || matches.length!==1 || !id.data.startsWith(d.device+".") || !z.string().uuid().safeParse(id.data.split(".")[1]).success)reject();
  const demo=d.mode==="DEMO" && process.env.NODE_ENV==="test" && process.env.TARS_UAE_SYNTHETIC==="true";
  if(d.mode==="DEMO"&&!demo)reject();
  return {...d,workerId:id.data,poll:demo&&portalGloballyEnabled()};
}

export async function authorizeDevice(app:FastifyInstance,request:FastifyRequest){
  const d=devicePolicy(request);
  const path=request.routeOptions.url?.split("/").pop();
  const body=request.body as {workerId?:string;mode?:string;jobId?:string;evidenceKey?:string;attempt?:number}|undefined;
  if(body?.workerId!==d.workerId)reject();
  if(path==="device-health" && body.mode===d.mode){
    if(!await app.prisma.operatingCompany.findUnique({where:{id:d.company},select:{id:true}}))reject();
    return;
  }
  if(!d.poll)reject();
  if(path==="claim")return;
  if(!["heartbeat","complete","fail","evidence"].includes(path??""))reject();
  const jobId=body.jobId??parseEvidenceKeyJobId(body.evidenceKey??"");
  if(!jobId)reject();
  const now=new Date();
  const job=await app.prisma.tarsPortalJob.findFirst({where:{id:jobId,lockedBy:d.workerId,companyId:d.company,
    portal:"TARS",kind:"EGRESS_CHECK",dedupeKey:{startsWith:"uae-demo:"},status:"RUNNING",attempt:body.attempt,
    heartbeatAt:{gt:new Date(now.getTime()-300000)}}});
  if(!job||!await app.prisma.tarsPortalAccount.findFirst({where:{companyId:d.company,portal:"TARS",enabled:true,
    leaseOwner:d.workerId,leaseExpiresAt:{gt:now}}}))reject();
}
