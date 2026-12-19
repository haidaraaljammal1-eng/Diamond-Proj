import * as salik from "../../salik/service";
import { createReadStream, existsSync } from "node:fs";
import path from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { env } from "src/config/env";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { PERMISSIONS } from "src/constants/permissions";
import { commonErrorResponses, dataResponse } from "src/lib/http/response";
import { requireAuth } from "src/lib/context/auth-context";
import { corsHeadersForOrigin, isCorsOriginAllowed } from "src/lib/http/cors-origin";
import { AppError } from "src/lib/errors/app-error";
import { ErrorCode } from "src/constants/error-codes";
import { createTarsPortalAdminService } from "src/modules/integrations/tars-portal/tars-portal-admin.service";
import { createTarsPortalFinesAdminService } from "src/modules/integrations/tars-portal/tars-portal-fines-admin.service";
import {
  PutTarsAccountBodySchema,
  SubmitLoginOtpBodySchema,
  TarsPortalCompanyPortalParams,
  TarsSessionRowSchema,
} from "src/modules/integrations/tars-portal/tars-portal-admin.schema";

const T = ["TARS Portal"];

export default async function tarsPortalAdminRoutes(fastify: FastifyInstance) {
  const app = fastify.withTypeProvider<ZodTypeProvider>();
  const svc = createTarsPortalAdminService(fastify);
  const finesSvc = createTarsPortalFinesAdminService(fastify);

  app.get("/salik",{
    schema:{summary:"Latest Salik snapshots for assigned operating companies",
      operationId:"listSalikReads",tags:T,permissions:[PERMISSIONS.TARS_OPERATE,PERMISSIONS.TARS_MANAGE],
      response:{200:dataResponse(z.array(salik.dashboard)),...commonErrorResponses}}
  },async(req,reply)=>{
    reply.header("Cache-Control","no-store");
    return {data:await salik.list(fastify,req)};
  });

  const TarsFinesStatusRowSchema = z.object({
    companyId: z.number().int(),
    companyCode: z.string(),
    companyName: z.string(),
    salikLastPulledAt: z.string().nullable(),
    finesLastPulledAt: z.string().nullable(),
    unmatchedCount: z.number().int(),
  });

  app.get(
    "/fines/status",
    {
      schema: {
        tags: T,
        permissions: [PERMISSIONS.TARS_OPERATE, PERMISSIONS.TARS_MANAGE],
        response: { 200: dataResponse(z.array(TarsFinesStatusRowSchema)), ...commonErrorResponses },
      },
    },
    async (request) => ({ data: await finesSvc.listStatus(requireAuth(request)) }),
  );

  app.post(
    "/fines/sync",
    {
      schema: {
        tags: T,
        permissions: [PERMISSIONS.TARS_OPERATE],
        body: z.object({ companyId: z.number().int() }),
        response: {
          200: dataResponse(z.object({ enqueued: z.number().int(), message: z.string().optional() })),
          ...commonErrorResponses,
        },
      },
    },
    async (request) => {
      const user = requireAuth(request);
      request.setAudit({
        action: "tars.portal.fines.sync",
        entityType: "tars_fine_sync_state",
        metadata: { companyId: request.body.companyId },
      });
      return { data: await finesSvc.triggerSync(user, request.body.companyId) };
    },
  );

  app.get(
    "/sessions",
    {
      schema: {
        summary: "List TARS/Salik portal session status",
        tags: T,
        permissions: [PERMISSIONS.TARS_OPERATE, PERMISSIONS.TARS_MANAGE],
        response: { 200: dataResponse(z.array(TarsSessionRowSchema)), ...commonErrorResponses },
      },
    },
    async (request) => ({ data: await svc.listSessions(requireAuth(request)) }),
  );

  app.post(
    "/sessions/:company/:portal/login",
    {
      schema: {
        tags: T,
        permissions: [PERMISSIONS.TARS_OPERATE],
        params: TarsPortalCompanyPortalParams,
        response: {
          200: dataResponse(z.object({ jobId: z.string().uuid() })),
          ...commonErrorResponses,
        },
      },
    },
    async (request) => {
      const user = requireAuth(request);
      const { company, portal } = request.params;
      request.setAudit({
        action: "tars.portal.login.enqueue",
        entityType: "tars_portal_account",
        metadata: { companyId: company, portal },
      });
      return { data: await svc.enqueueLogin(user, company, portal) };
    },
  );

  app.post(
    "/sessions/:company/:portal/otp",
    {
      config: { rateLimit: { max: 6, timeWindow: "1 minute" } },
      schema: {
        tags: T,
        permissions: [PERMISSIONS.TARS_OPERATE],
        params: TarsPortalCompanyPortalParams,
        body: SubmitLoginOtpBodySchema,
        response: { 200: dataResponse(z.object({ expiresAt: z.string() })), ...commonErrorResponses },
      },
    },
    async (request) => {
      const user = requireAuth(request);
      const { company, portal } = request.params;
      request.setAudit({
        action: "tars.portal.login_otp.submit",
        entityType: "tars_portal_account",
        metadata: { companyId: company, portal },
      });
      return {
        data: await svc.submitOtp(user, company, portal, request.body.code, request.body.challengeId),
      };
    },
  );

  app.get(
    "/accounts",
    {
      schema: {
        tags: T,
        permissions: [PERMISSIONS.TARS_MANAGE, PERMISSIONS.TARS_OPERATE],
        response: { 200: dataResponse(z.array(TarsSessionRowSchema)), ...commonErrorResponses },
      },
    },
    async (request) => ({ data: await svc.listSessions(requireAuth(request)) }),
  );

  app.put(
    "/accounts/:company/:portal",
    {
      schema: {
        tags: T,
        permissions: [PERMISSIONS.TARS_MANAGE],
        params: TarsPortalCompanyPortalParams,
        body: PutTarsAccountBodySchema,
        response: { 200: dataResponse(TarsSessionRowSchema), ...commonErrorResponses },
      },
    },
    async (request) => {
      const user = requireAuth(request);
      const { company, portal } = request.params;
      request.setAudit({
        action: "tars.portal.account.update",
        entityType: "tars_portal_account",
        metadata: {
          companyId: company,
          portal,
          enabled: request.body.enabled,
          dryRun: request.body.dryRun,
          passwordProvided: Boolean(request.body.password),
        },
      });
      const row = await svc.putAccount(user, company, portal, request.body);
      return {
        data: {
          companyId: row.companyId,
          companyCode: "",
          companyName: "",
          portal: row.portal,
          sessionStatus: row.sessionStatus,
          sessionExpiresAt: row.sessionExpiresAt,
          lastLoginAt: row.lastLoginAt,
          lastFailureCode: row.lastFailureCode,
          enabled: row.enabled,
          dryRun: row.dryRun,
          credentialsConfigured: row.credentialsConfigured,
          loginUsername: row.loginUsername,
          passwordHint: row.passwordHint,
          loginOtpExpiresAt: null,
          activeLoginJobId: null,
        },
      };
    },
  );

  app.get(
    "/evidence/:evidenceKey",
    {
      schema: {
        tags: T,
        permissions: [PERMISSIONS.TARS_MANAGE],
        params: z.object({ evidenceKey: z.string().min(1).max(256) }),
        response: { 200: z.any(), ...commonErrorResponses },
      },
    },
    async (request, reply) => {
      requireAuth(request);
      const key = request.params.evidenceKey.replace(/[^a-zA-Z0-9._-]/g, "");
      if (!key) {
        throw new AppError({
          code: ErrorCode.NOT_FOUND,
          message: "Evidence not found",
          statusCode: 404,
        });
      }
      const dir = path.join(env.FILE_STORAGE_DIR, "tars-evidence", key);
      const shot = path.join(dir, "screenshot.png");
      const html = path.join(dir, "page.html");
      if (existsSync(shot)) {
        return reply.type("image/png").send(createReadStream(shot));
      }
      if (existsSync(html)) {
        return reply.type("text/html; charset=utf-8").send(createReadStream(html));
      }
      throw new AppError({ code: ErrorCode.NOT_FOUND, message: "Evidence not found", statusCode: 404 });
    },
  );

  app.get(
    "/sessions/stream",
    {
      schema: {
        tags: T,
        permissions: [PERMISSIONS.TARS_OPERATE, PERMISSIONS.TARS_MANAGE],
        response: { 200: z.string(), ...commonErrorResponses },
      },
      config: { compress: false, rateLimit: { max: 20, timeWindow: "1 minute" } },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const identity = requireAuth(request);
      const origin = typeof request.headers.origin === "string" ? request.headers.origin : undefined;
      if (origin && !isCorsOriginAllowed(origin)) {
        throw new AppError({
          code: ErrorCode.FORBIDDEN,
          message: "Origin not allowed",
          statusCode: 403,
        });
      }
      request.setAudit({ skip: true });
      reply.hijack();
      reply.raw.writeHead(200, {
        ...corsHeadersForOrigin(origin),
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-store, must-revalidate",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
      reply.raw.flushHeaders?.();
      const write = (value: string) => {
        if (!reply.raw.writableEnded) reply.raw.write(value);
      };
      write(": ping\n\n");
      let lastPayload = "";
      const poll = async () => {
        try {
          const rows = await svc.listSessions(identity);
          const payload = JSON.stringify(rows);
          if (payload !== lastPayload) {
            lastPayload = payload;
            write(`event: tars.session\ndata: ${payload}\n\n`);
          }
        } catch {
          /* transient read failure: keep the timer and retry on the next tick */
        }
      };
      await poll().catch(() => cleanup());
      const timer = setInterval(() => void poll(), 2000);
      timer.unref?.();
      const heartbeat = setInterval(() => write(": ping\n\n"), 15_000);
      heartbeat.unref?.();
      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        clearInterval(timer);
        clearInterval(heartbeat);
        if (!reply.raw.writableEnded) reply.raw.end();
      };
      reply.raw.on("close", cleanup);
      request.raw.on("aborted", cleanup);
    },
  );
}
