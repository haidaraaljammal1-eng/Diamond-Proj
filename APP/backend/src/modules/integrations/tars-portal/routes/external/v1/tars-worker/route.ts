import * as salik from "../../../../salik/service";
import { observeWorker } from "src/modules/integrations/tars-portal/worker-presence";
import { jobDocument } from "../../../../job-document";
import { slots } from "../../../../../tars/portal-document";
import { authorizeDevice, deviceBinding, devicePoll, report } from "./device";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { env } from "src/config/env";
import { AppError } from "src/lib/errors/app-error";
import { ErrorCode } from "src/constants/error-codes";
import { commonErrorResponses, dataResponse } from "src/lib/http/response";
import { createTarsWorkerHttpService } from "src/modules/integrations/tars-portal/routes/external/v1/tars-worker/worker-http.service";

const T = ["TARS Worker API"];
const PortalKind = z.enum(["TARS", "SALIK"]);

function assertWorkerIp(request: FastifyRequest): void {
  const allow = env.TARS_WORKER_API_IP_ALLOWLIST?.trim();
  if (!allow) return;
  const allowed = new Set(
    allow
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
  const ip = request.ip;
  if (!allowed.has(ip)) {
    throw new AppError({
      code: ErrorCode.FORBIDDEN,
      message: "Worker API IP not allowed",
      context: { reason: "worker_ip_blocked" },
    });
  }
}

function requireIdempotencyKey(request: FastifyRequest): string {
  const k = request.headers["idempotency-key"];
  if (typeof k !== "string" || !k.trim()) {
    throw new AppError({
      code: ErrorCode.VALIDATION_ERROR,
      message: "An idempotency key is required",
      context: { reason: "idempotency_key_required" },
    });
  }
  return k.trim();
}

/** Mounted at /api/v1/tars-worker via api module re-export. */
export default async function tarsWorkerExternalRoutes(fastify: FastifyInstance) {
  const app = fastify.withTypeProvider<ZodTypeProvider>();
  const svc = createTarsWorkerHttpService(fastify);

  app.addHook("onRequest", async (request) => {
    assertWorkerIp(request);
  });

  const legacyFixtures =
    process.env.NODE_ENV === "test" &&
    process.env.RUN_INTEGRATION === "true" &&
    Boolean(process.env.TEST_DATABASE_URL) &&
    process.env.TEST_DATABASE_URL === process.env.DATABASE_URL &&
    process.env.TARS_UAE_DEVICES === undefined &&
    process.env.TARS_LEGACY_FIXTURES === "true";
  app.addHook("preHandler", async (request) => {
    if (
      legacyFixtures &&
      !request.routeOptions.url?.endsWith("/jobs/document") &&
      !request.routeOptions.url?.endsWith("/device-health")
    )
      return;
    // SALIK owns its own narrowly scoped, expiring read permissions. Neither path
    // can call TARS claim, session, evidence or contract endpoints with this grant.
    const path = request.routeOptions.url;
    if(path?.endsWith("/salik/begin") || path?.endsWith("/salik/finish")) {
      if(!salik.readGrant(request)) throw AppError.forbidden();
      return;
    }
    await authorizeDevice(fastify, request);
  });

  app.post(
    "/device-health",
    {
      schema: {
        tags: T,
        apiScopes: ["tars.worker"],
        body: report,
        response: {
          200: dataResponse(
            z.object({ accepted: z.boolean(), poll: z.boolean(), company: z.number(), salik: z.boolean().optional() }),
          ),
          ...commonErrorResponses,
        },
      },
    },
    async (request) => {
      const d = deviceBinding(request);
      const poll = await devicePoll(fastify, d);
      if (poll && request.body.browser === "OK") observeWorker(d.company);
      request.setAudit({
        action: "tars.worker.health",
        entityType: "device",
        metadata: { ...request.body, companyId: d.company },
      });
      return { data: { accepted: true, poll, company: d.company,
        ...(salik.readGrant(request)?{salik:true}:{}) } };
    },
  );

  app.post("/salik/begin", {
    schema: { tags:T, summary:"Acquire the due Salik read lease",operationId:"beginSalikRead",
      apiScopes:["tars.worker"],body:salik.owner,
      response:{200:dataResponse(salik.permit.nullable()),...commonErrorResponses} }
  },async (req,reply)=>{
    requireIdempotencyKey(req);
    reply.header("Cache-Control","no-store");
    const data=await salik.begin(fastify,req,req.body.workerId);
    if(data) req.setAudit({action:"salik.read.begin",entityType:"device",metadata:{companyId:data.companyId}});
    return {data};
  });
  app.post("/salik/finish", {
    bodyLimit: 9*1024*1024,
    schema:{tags:T,summary:"Record the leased Salik read",operationId:"finishSalikRead",
      apiScopes:["tars.worker"],body:salik.result,
      response:{200:dataResponse(z.object({status:z.string()})),...commonErrorResponses}}
  },async req=>{
    requireIdempotencyKey(req);
    const result=await salik.finish(fastify,req,req.body);
    req.setAudit({action:"salik.read.finish",entityType:"device",metadata:result});
    return {data:{status:result.status}};
  });

  app.post(
    "/claim",
    {
      schema: {
        summary: "Claim next portal job",
        tags: T,
        apiScopes: ["tars.worker"],
        body: z.object({ workerId: z.string().min(1).max(128) }),
        response: {
          200: dataResponse(z.object({ job: z.unknown().nullable() })),
          ...commonErrorResponses,
        },
      },
    },
    async (request) => {
      requireIdempotencyKey(request);
      const d = legacyFixtures ? null : deviceBinding(request);
      const scope = legacyFixtures
        ? {}
        : d!.mode === "DEMO"
          ? { demoCompany: d!.company }
          : d!.mode === "LIVE_READ_ONLY"
            ? { acceptanceCompany: d!.company, acceptanceDeviceId: d!.device }
            : {};
      return {
        data: await svc.claim(request.body.workerId, scope),
      };
    },
  );

  app.post(
    "/heartbeat",
    {
      schema: {
        tags: T,
        apiScopes: ["tars.worker"],
        body: z.object({ jobId: z.string().uuid(), workerId: z.string().min(1) }),
        response: { 200: dataResponse(z.object({ ok: z.boolean() })), ...commonErrorResponses },
      },
    },
    async (request) => ({ data: await svc.heartbeat(request.body.jobId, request.body.workerId) }),
  );

  app.post(
    "/complete",
    {
      schema: {
        tags: T,
        apiScopes: ["tars.worker"],
        body: z.object({
          jobId: z.string().uuid(),
          workerId: z.string().min(1),
          attempt: z.number().int().nonnegative(),
          result: z.unknown(),
          evidenceKey: z.string().nullable().optional(),
        }),
        response: { 200: dataResponse(z.object({ ok: z.boolean() })), ...commonErrorResponses },
      },
    },
    async (request) => {
      requireIdempotencyKey(request);
      request.setAudit({
        action: "tars.worker.job.complete",
        entityType: "tars_portal_job",
        entityId: request.body.jobId,
        metadata: { workerId: request.body.workerId, attempt: request.body.attempt },
      });
      return {
        data: await svc.complete({
          jobId: request.body.jobId,
          workerId: request.body.workerId,
          attempt: request.body.attempt,
          result: request.body.result as object,
          evidenceKey: request.body.evidenceKey ?? null,
        }),
      };
    },
  );

  app.post(
    "/fail",
    {
      schema: {
        tags: T,
        apiScopes: ["tars.worker"],
        body: z.object({
          jobId: z.string().uuid(),
          workerId: z.string().min(1),
          attempt: z.number().int().nonnegative(),
          errorCode: z.string().min(1).max(64),
          retry: z.boolean().optional(),
          evidenceKey: z.string().nullable().optional(),
        }),
        response: { 200: dataResponse(z.object({ ok: z.boolean() })), ...commonErrorResponses },
      },
    },
    async (request) => {
      requireIdempotencyKey(request);
      request.setAudit({
        action: "tars.worker.job.fail",
        entityType: "tars_portal_job",
        entityId: request.body.jobId,
        metadata: {
          workerId: request.body.workerId,
          attempt: request.body.attempt,
          errorCode: request.body.errorCode,
        },
      });
      return { data: await svc.fail(request.body) };
    },
  );

  app.get(
    "/account-secrets",
    {
      schema: {
        tags: T,
        apiScopes: ["tars.worker"],
        querystring: z.object({
          companyId: z.coerce.number().int(),
          portal: PortalKind,
          workerId: z.string().min(1).max(128),
        }),
        response: {
          200: dataResponse(z.object({ username: z.string(), password: z.string() }).nullable()),
          ...commonErrorResponses,
        },
      },
    },
    async (request) => {
      request.setAudit({
        action: "tars.worker.account_secrets",
        entityType: "tars_portal_account",
        metadata: {
          companyId: request.query.companyId,
          portal: request.query.portal,
          workerId: request.query.workerId,
        },
      });
      const creds = await svc.accountSecrets(
        request.query.companyId,
        request.query.portal,
        request.query.workerId,
      );
      return { data: creds };
    },
  );

  app.get(
    "/session",
    {
      schema: {
        tags: T,
        apiScopes: ["tars.worker"],
        querystring: z.object({
          companyId: z.coerce.number().int(),
          portal: PortalKind,
          workerId: z.string().min(1).max(128),
        }),
        response: {
          200: dataResponse(z.object({ storageStateJson: z.string().nullable() })),
          ...commonErrorResponses,
        },
      },
    },
    async (request) => ({
      data: await svc.getSession(request.query.companyId, request.query.portal, request.query.workerId),
    }),
  );

  app.put(
    "/session",
    {
      schema: {
        tags: T,
        apiScopes: ["tars.worker"],
        body: z.object({
          companyId: z.number().int(),
          portal: PortalKind,
          storageStateJson: z.string().min(2),
          workerId: z.string().min(1).max(128),
        }),
        response: { 200: dataResponse(z.object({ ok: z.boolean() })), ...commonErrorResponses },
      },
    },
    async (request) => {
      requireIdempotencyKey(request);
      return {
        data: await svc.putSession(
          request.body.companyId,
          request.body.portal,
          request.body.storageStateJson,
          request.body.workerId,
        ),
      };
    },
  );

  app.post(
    "/egress-schedule",
    {
      schema: {
        summary: "Enqueue hourly portal egress probes",
        tags: T,
        apiScopes: ["tars.worker"],
        response: {
          200: dataResponse(z.object({ enqueued: z.number() })),
          ...commonErrorResponses,
        },
      },
    },
    async (request) => {
      requireIdempotencyKey(request);
      return { data: await svc.scheduleEgressChecks() };
    },
  );

  app.post(
    "/submission-intent",
    {
      schema: {
        tags: T,
        apiScopes: ["tars.worker"],
        body: z.object({
          jobId: z.string().uuid(),
          workerId: z.string().min(1),
          phase: z.string().min(1),
          contractNumber: z.string().nullable().optional(),
        }),
        response: { 200: dataResponse(z.object({ ok: z.boolean() })), ...commonErrorResponses },
      },
    },
    async (request) => {
      requireIdempotencyKey(request);
      return { data: await svc.recordSubmissionIntent(request.body) };
    },
  );

  app.post(
    "/lifecycle-cycle",
    {
      schema: {
        summary: "Run TARS contract lifecycle poller (remote worker)",
        tags: T,
        apiScopes: ["tars.worker"],
        response: {
          200: dataResponse(
            z.object({
              activeCompanies: z.number().optional(),
              refreshed: z.number().optional(),
              updateStarted: z.number(),
            }),
          ),
          ...commonErrorResponses,
        },
      },
    },
    async (request) => {
      requireIdempotencyKey(request);
      const result = await svc.runLifecycleCycle();
      return {
        data: {
          activeCompanies: result.activeCompanies ?? 0,
          refreshed: result.refreshed ?? 0,
          updateStarted: result.updateStarted ?? 0,
        },
      };
    },
  );

  app.post(
    "/fines-cycle",
    {
      schema: {
        summary: "Enqueue scheduled Salik/fines pull jobs (remote worker poller)",
        tags: T,
        apiScopes: ["tars.worker"],
        response: {
          200: dataResponse(z.object({ companiesPolled: z.number(), jobsEnqueued: z.number() })),
          ...commonErrorResponses,
        },
      },
    },
    async (request) => {
      requireIdempotencyKey(request);
      const result = await svc.runFinesCycle();
      return { data: { companiesPolled: result.companiesPolled, jobsEnqueued: result.jobsEnqueued } };
    },
  );

  app.get(
    "/portal-account",
    {
      schema: {
        tags: T,
        apiScopes: ["tars.worker"],
        querystring: z.object({
          companyId: z.coerce.number().int(),
          portal: PortalKind,
          workerId: z.string().min(1).max(128),
        }),
        response: {
          200: dataResponse(
            z
              .object({
                enabled: z.boolean(),
                dryRun: z.boolean(),
                sessionStatus: z.string(),
                companyCode: z.string(),
                legalNameEn: z.string(),
              })
              .nullable(),
          ),
          ...commonErrorResponses,
        },
      },
    },
    async (request) => ({
      data: await svc.portalAccount(
        request.query.companyId,
        request.query.portal,
        request.query.workerId,
      ),
    }),
  );

  app.patch(
    "/portal-account/session-status",
    {
      schema: {
        tags: T,
        apiScopes: ["tars.worker"],
        body: z.object({
          companyId: z.number().int(),
          portal: PortalKind,
          workerId: z.string().min(1).max(128),
          sessionStatus: z.string().min(1),
          lastFailureCode: z.string().nullable().optional(),
          lastLoginAt: z.string().nullable().optional(),
          sessionExpiresAt: z.string().nullable().optional(),
        }),
        response: { 200: dataResponse(z.object({ ok: z.boolean() })), ...commonErrorResponses },
      },
    },
    async (request) => {
      requireIdempotencyKey(request);
      return {
        data: await svc.setPortalSessionStatus(
          request.body.companyId,
          request.body.portal,
          request.body.workerId,
          request.body,
        ),
      };
    },
  );

  app.post(
    "/jobs/document",
    {
      schema: {
        tags: T,
        apiScopes: ["tars.worker"],
        body: z
          .object({ workerId: z.string().min(1), jobId: z.string().uuid(), slot: z.enum(slots) })
          .strict(),
        response: {
          200: dataResponse(
            z.object({
              jobId: z.string(),
              contractId: z.string(),
              slot: z.enum(slots),
              mime: z.string(),
              size: z.number(),
              sha256: z.string(),
              content: z.string(),
            }),
          ),
          ...commonErrorResponses,
        },
      },
    },
    async (request, reply) => {
      reply.header("cache-control", "private, no-store");
      request.setAudit({
        action: "tars.worker.document",
        entityType: "portal_job",
        metadata: { jobId: request.body.jobId, slot: request.body.slot },
      });
      return { data: await jobDocument(fastify, request.body) };
    },
  );

  app.post(
    "/jobs/mark-waiting-otp",
    {
      schema: {
        tags: T,
        apiScopes: ["tars.worker"],
        body: z.object({
          destination: z
            .string()
            .regex(/^(SMS|Email)( \*{3}\d{2})?$/)
            .optional(),
          jobId: z.string().uuid(),
          workerId: z.string().min(1),
        }),
        response: {
          200: dataResponse(z.object({ challengeId: z.string().uuid(), expiresAt: z.string() })),
          ...commonErrorResponses,
        },
      },
    },
    async (request) => ({
      data: await svc.markWaitingOtp(
        request.body.jobId,
        request.body.workerId,
        request.body.destination,
      ),
    }),
  );

  app.post(
    "/jobs/pause-waiting-input",
    {
      schema: {
        tags: T,
        apiScopes: ["tars.worker"],
        body: z.object({
          jobId: z.string().uuid(),
          workerId: z.string().min(1),
          stage: z.string().min(1),
          externalRentalDid: z.string().nullable().optional(),
          result: z.unknown(),
        }),
        response: { 200: dataResponse(z.object({ ok: z.boolean() })), ...commonErrorResponses },
      },
    },
    async (request) => {
      requireIdempotencyKey(request);
      return {
        data: await svc.pauseWaitingInput(request.body.jobId, request.body.workerId, {
          stage: request.body.stage,
          externalRentalDid: request.body.externalRentalDid,
          result: request.body.result as object,
        }),
      };
    },
  );

  app.get(
    "/contract-integration",
    {
      schema: {
        tags: T,
        apiScopes: ["tars.worker"],
        querystring: z.object({ contractId: z.string().uuid(), workerId: z.string().min(1) }),
        response: {
          200: dataResponse(z.object({ externalRentalDid: z.string().nullable() })),
          ...commonErrorResponses,
        },
      },
    },
    async (request) => ({
      data: await svc.contractIntegration(request.query.contractId, request.query.workerId),
    }),
  );

  app.post(
    "/ingest/observations",
    {
      schema: {
        tags: T,
        apiScopes: ["tars.worker"],
        body: z.object({
          workerId: z.string().min(1),
          companyId: z.number().int(),
          portal: PortalKind,
          syncKind: z.enum(["FINES", "SALIK"]),
          observations: z.array(z.unknown()),
          rejectedCount: z.number().int().optional(),
        }),
        response: {
          200: dataResponse(
            z.object({
              created: z.number().optional(),
              duplicated: z.number().optional(),
              unmatched: z.number().optional(),
              ambiguous: z.number().optional(),
            }),
          ),
          ...commonErrorResponses,
        },
      },
    },
    async (request) => {
      requireIdempotencyKey(request);
      return {
        data: await svc.ingestObservations(request.body.workerId, {
          companyId: request.body.companyId,
          portal: request.body.portal,
          syncKind: request.body.syncKind,
          observations: request.body
            .observations as import("src/modules/road-liabilities/road-liability.types").NormalizedRoadObservationInput[],
          rejectedCount: request.body.rejectedCount,
        }),
      };
    },
  );

  app.post(
    "/login-otp/notify",
    {
      schema: {
        tags: T,
        apiScopes: ["tars.worker"],
        body: z.object({
          workerId: z.string().min(1),
          jobId: z.string().uuid(),
          companyId: z.number().int(),
          portal: PortalKind,
          companyName: z.string().min(1),
        }),
        response: { 200: dataResponse(z.object({ ok: z.boolean() })), ...commonErrorResponses },
      },
    },
    async (request) => ({ data: await svc.notifyLoginOtp(request.body) }),
  );

  app.post(
    "/login-otp/wait",
    {
      schema: {
        tags: T,
        apiScopes: ["tars.worker"],
        body: z.object({
          companyId: z.number().int(),
          portal: PortalKind,
          workerId: z.string().min(1),
          jobId: z.string().uuid(),
          challengeId: z.string().uuid(),
          timeoutMs: z.number().int().positive().max(25_000),
          pollIntervalMs: z.number().int().positive().max(10_000),
        }),
        response: {
          200: dataResponse(z.object({ code: z.string().nullable() })),
          ...commonErrorResponses,
        },
      },
    },
    async (request) => ({
      data: await svc.waitLoginOtp(
        request.body.companyId,
        request.body.portal,
        request.body.workerId,
        request.body.timeoutMs,
        request.body.pollIntervalMs,
        { jobId: request.body.jobId, challengeId: request.body.challengeId },
      ),
    }),
  );

  app.post(
    "/login-otp/clear",
    {
      schema: {
        tags: T,
        apiScopes: ["tars.worker"],
        body: z.object({
          companyId: z.number().int(),
          portal: PortalKind,
          workerId: z.string().min(1),
          jobId: z.string().uuid(),
          challengeId: z.string().uuid(),
        }),
        response: { 200: dataResponse(z.object({ ok: z.boolean() })), ...commonErrorResponses },
      },
    },
    async (request) => ({
      data: await svc.clearLoginOtpCode(
        request.body.companyId,
        request.body.portal,
        request.body.workerId,
        request.body,
      ),
    }),
  );

  app.post(
    "/fines-sync-error",
    {
      schema: {
        tags: T,
        apiScopes: ["tars.worker"],
        body: z.object({
          companyId: z.number().int(),
          kind: z.enum(["FINES", "SALIK"]),
          errorCode: z.string().min(1),
          workerId: z.string().min(1),
        }),
        response: { 200: dataResponse(z.object({ ok: z.boolean() })), ...commonErrorResponses },
      },
    },
    async (request) => ({
      data: await svc.finesSyncError(
        request.body.companyId,
        request.body.kind,
        request.body.errorCode,
        request.body.workerId,
      ),
    }),
  );

  app.post(
    "/evidence",
    {
      schema: {
        tags: T,
        apiScopes: ["tars.worker"],
        body: z.object({
          evidenceKey: z.string().min(1).max(256),
          workerId: z.string().min(1).max(128),
          html: z.string().max(2_000_000).optional(),
          screenshotBase64: z.string().max(8_000_000).optional(),
        }),
        response: {
          200: dataResponse(z.object({ ok: z.boolean(), evidenceKey: z.string() })),
          ...commonErrorResponses,
        },
      },
    },
    async (request) => {
      requireIdempotencyKey(request);
      request.setAudit({
        action: "tars.worker.evidence",
        entityType: "tars_portal_job",
        metadata: { workerId: request.body.workerId, evidenceKey: request.body.evidenceKey },
      });
      return { data: await svc.evidence(request.body) };
    },
  );
}
