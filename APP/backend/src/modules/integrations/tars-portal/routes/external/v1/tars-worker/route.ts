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
  const allowed = new Set(allow.split(",").map((s) => s.trim()).filter(Boolean));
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

  app.post("/claim", {
    schema: {
      summary: "Claim next portal job",
      tags: T,
      apiScopes: ["tars.worker"],
      body: z.object({ workerId: z.string().min(1).max(128) }),
      response: { 200: dataResponse(z.object({ job: z.unknown().nullable() })), ...commonErrorResponses },
    },
  }, async (request) => {
    requireIdempotencyKey(request);
    return { data: await svc.claim(request.body.workerId) };
  });

  app.post("/heartbeat", {
    schema: {
      tags: T,
      apiScopes: ["tars.worker"],
      body: z.object({ jobId: z.string().uuid(), workerId: z.string().min(1) }),
      response: { 200: dataResponse(z.object({ ok: z.boolean() })), ...commonErrorResponses },
    },
  }, async (request) => ({ data: await svc.heartbeat(request.body.jobId, request.body.workerId) }));

  app.post("/complete", {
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
  }, async (request) => {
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
  });

  app.post("/fail", {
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
  }, async (request) => {
    requireIdempotencyKey(request);
    request.setAudit({
      action: "tars.worker.job.fail",
      entityType: "tars_portal_job",
      entityId: request.body.jobId,
      metadata: { workerId: request.body.workerId, attempt: request.body.attempt, errorCode: request.body.errorCode },
    });
    return { data: await svc.fail(request.body) };
  });

  app.get("/account-secrets", {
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
  }, async (request) => {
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
  });

  app.get("/session", {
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
  }, async (request) => ({
    data: await svc.getSession(
      request.query.companyId,
      request.query.portal,
      request.query.workerId,
    ),
  }));

  app.put("/session", {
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
  }, async (request) => {
    requireIdempotencyKey(request);
    return {
      data: await svc.putSession(
        request.body.companyId,
        request.body.portal,
        request.body.storageStateJson,
        request.body.workerId,
      ),
    };
  });

  app.post("/lifecycle-cycle", {
    schema: {
      summary: "Run TARS contract lifecycle poller (remote worker)",
      tags: T,
      apiScopes: ["tars.worker"],
      response: {
        200: dataResponse(
          z.object({
            createStarted: z.number(),
            updateStarted: z.number(),
            returnStarted: z.number(),
            settleStarted: z.number(),
          }),
        ),
        ...commonErrorResponses,
      },
    },
  }, async (request) => {
    requireIdempotencyKey(request);
    const result = await svc.runLifecycleCycle();
    return {
      data: {
        createStarted: result.createStarted ?? 0,
        updateStarted: result.updateStarted ?? 0,
        returnStarted: result.returnStarted ?? 0,
        settleStarted: result.settleStarted ?? 0,
      },
    };
  });

  app.post("/fines-cycle", {
    schema: {
      summary: "Enqueue scheduled Salik/fines pull jobs (remote worker poller)",
      tags: T,
      apiScopes: ["tars.worker"],
      response: { 200: dataResponse(z.object({ companiesPolled: z.number(), jobsEnqueued: z.number() })), ...commonErrorResponses },
    },
  }, async (request) => {
    requireIdempotencyKey(request);
    const result = await svc.runFinesCycle();
    return { data: { companiesPolled: result.companiesPolled, jobsEnqueued: result.jobsEnqueued } };
  });

  app.post("/evidence", {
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
  }, async (request) => {
    requireIdempotencyKey(request);
    request.setAudit({
      action: "tars.worker.evidence",
      entityType: "tars_portal_job",
      metadata: { workerId: request.body.workerId, evidenceKey: request.body.evidenceKey },
    });
    return { data: await svc.evidence(request.body) };
  });
}