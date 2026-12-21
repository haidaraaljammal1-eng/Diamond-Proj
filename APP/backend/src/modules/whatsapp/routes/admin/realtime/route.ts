import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { PERMISSIONS } from "src/constants/permissions";
import { ErrorCode } from "src/constants/error-codes";
import { AppError } from "src/lib/errors/app-error";
import { commonErrorResponses } from "src/lib/http/response";
import { requireAuth } from "src/lib/context/auth-context";
import {
  WHATSAPP_REALTIME_HEARTBEAT_MS,
} from "src/modules/whatsapp/whatsapp.constants";
import { formatSseFrame } from "src/modules/whatsapp/whatsapp.realtime";
import { startWhatsAppRealtimeFanout } from "src/modules/whatsapp/whatsapp.realtime-fanout";
import {
  latestWhatsAppRealtimeId,
  listWhatsAppRealtimeSince,
  shouldResyncWhatsAppRealtime,
} from "src/modules/whatsapp/whatsapp.realtime-outbox";
import { getWhatsAppRealtimePublisher } from "src/modules/whatsapp/whatsapp.realtime-publisher";
import {
  isWhatsAppRealtimeAccessLive,
  WHATSAPP_REALTIME_ACCESS_RECHECK_MS,
} from "src/modules/whatsapp/whatsapp.realtime-access";
import { corsHeadersForOrigin, isCorsOriginAllowed } from "src/lib/http/cors-origin";

const T = ["WhatsApp"];

const LastEventIdHeader = z
  .object({
    "last-event-id": z.string().regex(/^[0-9]+$/).optional(),
  })
  .passthrough();

export default async function whatsappRealtimeRoutes(fastify: FastifyInstance) {
  const app = fastify.withTypeProvider<ZodTypeProvider>();
  const hub = getWhatsAppRealtimePublisher();
  let stopFanout: (() => void) | undefined;

  fastify.addHook("onListen", async () => {
    stopFanout = startWhatsAppRealtimeFanout(fastify.prisma, fastify.log);
  });
  fastify.addHook("onClose", async () => {
    stopFanout?.();
  });

  app.get(
    "/",
    {
      config: {
        compress: false,
        rateLimit: {
          max: 20,
          timeWindow: "1 minute",
        },
      },
      schema: {
        summary: "WhatsApp Inbox SSE stream (notification only; REST remains source of truth)",
        operationId: "streamWhatsAppRealtime",
        tags: T,
        permissions: [PERMISSIONS.WHATSAPP_READ],
        headers: LastEventIdHeader,
        response: {
          200: z.string(),
          ...commonErrorResponses,
        },
      },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      if (hub.atCapacity) {
        throw new AppError({
          code: ErrorCode.RATE_LIMITED,
          message: "Too many requests, please try again later",
          statusCode: 429,
        });
      }

      const identity = requireAuth(request);
      request.setAudit({ skip: true });
      const requestOrigin =
        typeof request.headers.origin === "string" ? request.headers.origin : undefined;
      if (requestOrigin && !isCorsOriginAllowed(requestOrigin)) {
        throw new AppError({
          code: ErrorCode.FORBIDDEN,
          message: "Origin not allowed",
          statusCode: 403,
        });
      }
      reply.hijack();
      reply.raw.writeHead(200, {
        ...corsHeadersForOrigin(requestOrigin),
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-store, must-revalidate",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
      reply.raw.flushHeaders?.();
    request.raw.setTimeout(0);
    reply.raw.setTimeout(0);

      const lastEventIdHeader = request.headers["last-event-id"];
      const afterId =
        typeof lastEventIdHeader === "string" && /^[0-9]+$/.test(lastEventIdHeader)
          ? Number(lastEventIdHeader)
          : 0;

      fastify.log.info(
        { userId: identity.id, afterId },
        "whatsapp sse subscriber connected",
      );

      const write = (chunk: string) => {
        if (!reply.raw.writableEnded) reply.raw.write(chunk);
      };

      if (afterId > 0) {
        const limit = 100;
        const missed = await listWhatsAppRealtimeSince(fastify.prisma, afterId, limit + 1);
        const latestId = await latestWhatsAppRealtimeId(fastify.prisma);
        if (
          shouldResyncWhatsAppRealtime({
            returnedCount: missed.length,
            limit,
            afterId,
            latestId,
          })
        ) {
          write(
            formatSseFrame({
              eventId: String(Math.max(latestId, afterId)),
              type: "whatsapp.realtime.resync",
              occurredAt: new Date().toISOString(),
            }),
          );
        } else {
          for (const event of missed) write(formatSseFrame(event));
        }
      }

      write(": ping\n\n");

      const unsubscribe = hub.subscribe((event) => {
        write(formatSseFrame(event));
      });
      const heartbeat = setInterval(() => write(": ping\n\n"), WHATSAPP_REALTIME_HEARTBEAT_MS);
      heartbeat.unref?.();

      let cleaned = false;
      let checkingAccess = false;
      const accessCheck = setInterval(() => {
        if (checkingAccess || cleaned) return;
        checkingAccess = true;
        void isWhatsAppRealtimeAccessLive(fastify.prisma, identity)
          .catch(() => false)
          .then((live) => {
            if (live || cleaned) return;
            fastify.log.info({ userId: identity.id }, "whatsapp sse subscriber access ended");
            cleanup();
          })
          .finally(() => {
            checkingAccess = false;
          });
      }, WHATSAPP_REALTIME_ACCESS_RECHECK_MS);
      accessCheck.unref?.();

      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        clearInterval(heartbeat);
        clearInterval(accessCheck);
        unsubscribe();
        fastify.log.info(
          { userId: identity.id, subscribers: hub.subscriberCount },
          "whatsapp sse subscriber disconnected",
        );
        if (!reply.raw.writableEnded) reply.raw.end();
      };

      // Hijacked SSE must not listen on request "close": for GET the request body
      // ends immediately, which would tear down the stream while the client is still connected.
      reply.raw.on("close", cleanup);
      request.raw.on("aborted", cleanup);
      const socket = reply.raw.socket;
      if (socket) socket.on("close", cleanup);
    },
  );
}
