import { readPortalSubmissionIntent } from "src/modules/integrations/tars-portal/portal-external-mutation";
import type { FastifyRequest, FastifyInstance } from "fastify";
import { z } from "zod";
import { AppError } from "src/lib/errors/app-error";
import { ErrorCode } from "src/constants/error-codes";
import { portalGloballyEnabled } from "src/modules/integrations/tars-portal/portal-active.cache";
import { parseEvidenceKeyJobId } from "./evidence-key";
import {
  createUaeAcceptanceGrantService,
  grantRowToLiveGrant,
  UAE_ACCEPTANCE_DEDUPE_PREFIX,
} from "src/modules/integrations/tars/uae-acceptance-grant.service";
import { readGrantFromPayload, realReadPermitted } from "src/modules/integrations/tars/uae-policy";

const mode = z.enum(["DEMO", "DISCOVERY", "LIVE_READ_ONLY"]);
const binding = z
  .object({
    prefix: z.string().min(5),
    device: z.string().uuid(),
    company: z.number().int().positive(),
    // Explicit secondary scope for Salik only. Never widens the device's TARS company.
    salikCompanies: z.array(z.number().int().positive()).max(2).optional(),
    mode,
  })
  .strict();
const instance = z.string().regex(/^[a-f0-9-]{36}\.[a-f0-9-]{36}$/);
export const report = z
  .object({
    workerId: instance,
    mode,
    version: z.enum([
      "1.0.0-rc.1",
      "1.0.0-rc.2",
      "1.0.0-rc.3",
      "1.0.0-rc.4",
      "1.0.0-rc.5",
      "1.0.0-rc.6",
      "1.0.0-rc.6.1",
      "1.0.0-rc.6.1.2",
      "1.0.0-rc.6.1.3",
      "1.0.0-rc.6.1.4",
    ]),
    browser: z.enum(["OK", "FAILED"]),
    ok: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
    uncertain: z.number().int().nonnegative(),
  })
  .strict();

const ACCEPTANCE_READ_KINDS = new Set(["LOGIN", "EGRESS_CHECK", "LOOKUP_AGREEMENT"]);

function reject(): never {
  throw new AppError({ code: ErrorCode.FORBIDDEN, message: "Worker policy denied" });
}

export type DeviceBinding = z.infer<typeof binding> & { workerId: string };

export function deviceBinding(request: FastifyRequest): DeviceBinding {
  const token = request.headers.authorization?.match(/^Bearer ([^. ]+)\.[^ ]+$/i);
  const id = instance.safeParse(request.headers["x-diamond-instance"]);
  let raw: unknown;
  try {
    raw = JSON.parse(process.env.TARS_UAE_DEVICES ?? "[]");
  } catch {
    reject();
  }
  const list = z.array(binding).safeParse(raw);
  if (!token || !id.success || !list.success) reject();
  const matches = list.data.filter((d) => d.prefix === token[1]);
  const d = matches[0];
  if (
    !d ||
    matches.length !== 1 ||
    !id.data.startsWith(d.device + ".") ||
    !z.string().uuid().safeParse(id.data.split(".")[1]).success
  )
    reject();
  const demo =
    d.mode === "DEMO" &&
    process.env.NODE_ENV === "test" &&
    process.env.TARS_UAE_SYNTHETIC === "true" &&
    process.env.RUN_INTEGRATION === "true" &&
    process.env.TEST_DATABASE_URL === process.env.DATABASE_URL &&
    new URL(process.env.DATABASE_URL!).pathname === "/haidara_test";
  if (d.mode === "DEMO" && (!demo || !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(request.ip)))
    reject();
  return { ...d, workerId: id.data };
}

function demoPollEnabled(binding: DeviceBinding): boolean {
  return (
    binding.mode === "DEMO" &&
    process.env.NODE_ENV === "test" &&
    process.env.TARS_UAE_SYNTHETIC === "true" &&
    process.env.RUN_INTEGRATION === "true" &&
    process.env.TEST_DATABASE_URL === process.env.DATABASE_URL &&
    new URL(process.env.DATABASE_URL!).pathname === "/haidara_test" &&
    portalGloballyEnabled()
  );
}

export async function devicePoll(app: FastifyInstance, d: DeviceBinding): Promise<boolean> {
  if (d.mode === "DISCOVERY") return false;
  if (d.mode === "DEMO") return demoPollEnabled(d);
  if (d.mode === "LIVE_READ_ONLY") {
    if (!portalGloballyEnabled()) return false;
    const grants = createUaeAcceptanceGrantService(app.prisma);
    const grant = await grants.findActiveGrant(d.company, d.device);
    return Boolean(grant);
  }
  return false;
}

/** @deprecated Use deviceBinding + devicePoll */
export function devicePolicy(request: FastifyRequest) {
  const d = deviceBinding(request);
  return { ...d, poll: false };
}

async function assertAcceptanceJobAuthorized(
  app: FastifyInstance,
  job: {
    companyId: number;
    kind: string;
    dedupeKey: string;
    payload: unknown;
  },
  d: DeviceBinding,
) {
  if (!job.dedupeKey.startsWith(UAE_ACCEPTANCE_DEDUPE_PREFIX)) reject();
  if (!ACCEPTANCE_READ_KINDS.has(job.kind)) reject();
  const grantId = (job.payload as { acceptanceGrantId?: string }).acceptanceGrantId;
  if (typeof grantId !== "string") reject();
  const grants = createUaeAcceptanceGrantService(app.prisma);
  const row = await grants.resolveBoundGrant(grantId, d.company, d.device);
  if (!row || !row.operations.includes(job.kind)) reject();
  const stamped = readGrantFromPayload(job.payload);
  const authoritative = grantRowToLiveGrant(row);
  if (
    !stamped ||
    stamped.company !== authoritative.company ||
    stamped.device !== authoritative.device ||
    stamped.origin !== authoritative.origin ||
    stamped.profileHash !== authoritative.profileHash ||
    stamped.purpose !== authoritative.purpose ||
    stamped.expires !== authoritative.expires ||
    stamped.operations.join("|") !== authoritative.operations.join("|")
  )
    reject();
  if (!realReadPermitted(job.companyId, d.device, job.kind, authoritative)) reject();
}

export async function authorizeDevice(app: FastifyInstance, request: FastifyRequest) {
  const d = deviceBinding(request);
  const poll = await devicePoll(app, d);

  const path = request.routeOptions.url?.split("/tars-worker/").pop() ?? "";
  const body = (request.method === "GET" ? request.query : request.body) as
    | Record<string, unknown>
    | undefined;
  if (!body || body.workerId !== d.workerId) reject();
  if (path === "device-health" && body.mode === d.mode) {
    if (
      !(await app.prisma.operatingCompany.findUnique({
        where: { id: d.company },
        select: { id: true },
      }))
    )
      reject();
    return;
  }
  if (!poll) reject();
  if (path === "claim") return;
  const jobId =
    body.jobId ??
    (path === "evidence"
      ? parseEvidenceKeyJobId(String(body.evidenceKey))
      : request.headers["x-diamond-job"]);
  if (typeof jobId !== "string" || !z.string().uuid().safeParse(jobId)) reject();
  const now = new Date();
  const demoMode = d.mode === "DEMO";
  const acceptanceMode = d.mode === "LIVE_READ_ONLY";
  const job = await app.prisma.tarsPortalJob.findFirst({
    where: {
      id: jobId,
      lockedBy: d.workerId,
      companyId: d.company,
      status: { in: ["RUNNING", "WAITING_OTP"] },
      heartbeatAt: { gt: new Date(now.getTime() - 300000) },
      ...(demoMode ? { dedupeKey: { startsWith: "uae-demo:" } } : {}),
      ...(acceptanceMode ? { dedupeKey: { startsWith: UAE_ACCEPTANCE_DEDUPE_PREFIX } } : {}),
    },
  });
  if (
    !job ||
    job.portal !== "TARS" ||
    (body.attempt !== undefined && body.attempt !== job.attempt) ||
    (body.companyId !== undefined && body.companyId !== d.company) ||
    (body.portal !== undefined && body.portal !== job.portal) ||
    !(await app.prisma.tarsPortalAccount.findFirst({
      where: {
        companyId: d.company,
        portal: job.portal,
        enabled: true,
        leaseOwner: d.workerId,
        leaseExpiresAt: { gt: now },
      },
    }))
  )
    reject();

  if (acceptanceMode) await assertAcceptanceJobAuthorized(app, job, d);

  const pull = job.kind === "PULL_SALIK" ? "SALIK" : job.kind === "PULL_FINES" ? "FINES" : null;
  const mutation = [
    "CREATE_RENTAL",
    "UPDATE_RENTAL",
    "RETURN_RENTAL",
    "SETTLE_RENTAL",
    "CANCEL_RENTAL",
  ].includes(job.kind);
  if (acceptanceMode && (mutation || pull)) reject();
  if (!acceptanceMode) {
    if (!["EGRESS_CHECK", "LOGIN"].includes(job.kind) && !mutation && !pull) reject();
    if (((mutation || job.kind === "PULL_FINES") && job.portal !== "TARS") || job.kind === "PULL_SALIK")
      reject();
  }
  if (path === "complete" && mutation) {
    const did = (body.result as { externalRentalDid?: unknown } | undefined)?.externalRentalDid;
    if (
      readPortalSubmissionIntent(job)?.phase !== job.kind.replace("_RENTAL", "") &&
      !(job.kind === "CREATE_RENTAL" && job.externalRentalDid && job.externalRentalDid === did)
    )
      reject();
  }
  if (["heartbeat", "complete", "fail", "evidence"].includes(path)) return;
  if (job.kind === "EGRESS_CHECK") reject();
  if (["portal-account", "session"].includes(path)) return;
  const readOrAuth =
    job.kind === "LOGIN" ||
    job.kind === "LOOKUP_AGREEMENT" ||
    pull ||
    (!acceptanceMode && mutation);
  if (readOrAuth) {
    if (["jobs/mark-waiting-otp", "login-otp/wait", "login-otp/clear"].includes(path)) return;
    if (["portal-account/session-status", "account-secrets", "login-otp/notify"].includes(path)) return;
  }
  if (!acceptanceMode && path === "submission-intent" && mutation && body.phase + "_RENTAL" === job.kind)
    return;
  if (!acceptanceMode && path === "jobs/document" && job.kind === "CREATE_RENTAL" && job.contractId)
    return;
  if (!acceptanceMode && path === "jobs/pause-waiting-input" && job.kind === "CREATE_RENTAL") return;
  if (
    !acceptanceMode &&
    path === "contract-integration" &&
    mutation &&
    job.contractId &&
    body.contractId === job.contractId
  )
    return;
  if (
    pull &&
    ((path === "ingest/observations" && body.syncKind === pull) ||
      (path === "fines-sync-error" && body.kind === pull))
  )
    return;
  reject();
}