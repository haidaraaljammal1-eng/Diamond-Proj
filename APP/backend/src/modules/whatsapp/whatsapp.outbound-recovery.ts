import type { FastifyBaseLogger } from "fastify";
import type { PrismaClient } from "@prisma/client";
import { withTransaction } from "src/lib/db/transaction";
import { archiveWhatsAppProviderMedia } from "src/modules/whatsapp/whatsapp.media-archive";
import { applyDeferredMessageRevisions } from "src/modules/whatsapp/whatsapp.message-revision";
import { materializeOutboundEchoMessage } from "src/modules/whatsapp/whatsapp.outbound-echo.service";
import { reconcileOutboundStatusEvents } from "src/modules/whatsapp/whatsapp.outbound-status";
import { writeWhatsAppRealtimeEvent } from "src/modules/whatsapp/whatsapp.realtime-outbox";
import { publishWhatsAppRealtime } from "src/modules/whatsapp/whatsapp.realtime-publisher";
import type { WhatsAppRealtimeEvent } from "src/modules/whatsapp/whatsapp.realtime";
import { parseWhapiWebhookBatch, type ParsedWhapiWebhook } from "src/modules/whatsapp/whapi.webhook-parse";

/** A send still PENDING after this long has an unknown outcome. It is never resent. */
export const WHATSAPP_PENDING_SEND_STALE_MS = 5 * 60_000;
/** Echo held back while an in-flight Diamond send might still claim its provider id. */
export const WHATSAPP_ECHO_DEFERRED = "WHATSAPP_ECHO_AWAITING_SEND_RESULT";
export const WHATSAPP_SEND_OUTCOME_UNCONFIRMED = "WHATSAPP_SEND_OUTCOME_UNCONFIRMED";
const BATCH = 50;

type Log = Pick<FastifyBaseLogger, "warn" | "info">;

/** Stored echo of a message sent from the office number (phone, web, or this API). */
export async function materializeWhapiOutboundEcho(
  prisma: PrismaClient,
  log: Log,
  parsed: ParsedWhapiWebhook,
  input: { connectionId: string; receivedAt: Date; webhookEventId: string },
): Promise<void> {
  if (!parsed.providerMessageId || !parsed.customerWaId || !parsed.chatId) return;
  const echoed = await materializeOutboundEchoMessage(prisma, {
    connectionId: input.connectionId,
    customerWaId: parsed.customerWaId,
    providerChatId: parsed.chatId,
    providerMessageId: parsed.providerMessageId,
    messageType: parsed.messageType,
    textBody: parsed.textBody,
    caption: parsed.caption,
    mediaFilename: parsed.mediaFilename,
    providerMediaId: parsed.providerMediaId,
    mediaMimeType: parsed.mediaMimeType,
    voiceNote: parsed.voiceNote,
    providerOccurredAt: parsed.occurredAt,
    receivedAt: input.receivedAt,
    webhookEventId: input.webhookEventId,
    source: parsed.source,
  });
  if (parsed.providerMediaId) {
    void archiveWhatsAppProviderMedia(prisma, echoed.messageId).catch((err) => {
      log.warn({ err, messageId: echoed.messageId }, "whatsapp media archive skipped");
    });
  }
  publishWhatsAppRealtime(
    await reconcileOutboundStatusEvents(prisma, {
      connectionId: input.connectionId,
      providerMessageId: parsed.providerMessageId,
    }),
  );
  await applyDeferredMessageRevisions(prisma, input.connectionId, parsed.providerMessageId);
}

/** After a send learns its provider id, an echo held for it belongs to that send. */
export async function releaseDeferredEchoesFor(
  prisma: PrismaClient,
  connectionId: string,
  providerMessageId: string,
): Promise<void> {
  await prisma.whatsAppWebhookEvent.updateMany({
    where: {
      connectionId,
      providerMessageId,
      status: "RECEIVED",
      failureCode: WHATSAPP_ECHO_DEFERRED,
    },
    data: { status: "PROCESSED", processedAt: new Date(), failureCode: null },
  });
  await applyDeferredMessageRevisions(prisma, connectionId, providerMessageId);
}

async function expireStalePendingSends(prisma: PrismaClient, now: Date): Promise<number> {
  const stale = await prisma.whatsAppOutboundAttempt.findMany({
    where: { state: "PENDING", createdAt: { lt: new Date(now.getTime() - WHATSAPP_PENDING_SEND_STALE_MS) } },
    orderBy: { createdAt: "asc" },
    take: BATCH,
    select: { messageId: true },
  });
  let expired = 0;
  for (const row of stale) {
    const events = await withTransaction(prisma, async (tx) => {
      const claimed = await tx.whatsAppOutboundAttempt.updateMany({
        where: { messageId: row.messageId, state: "PENDING" },
        data: {
          state: "UNKNOWN",
          safeProviderErrorCode: WHATSAPP_SEND_OUTCOME_UNCONFIRMED,
          completedAt: now,
        },
      });
      if (claimed.count === 0) return null;
      await tx.whatsAppMessage.updateMany({
        where: { id: row.messageId, sendState: "PENDING" },
        data: { sendState: "UNKNOWN" },
      });
      const message = await tx.whatsAppMessage.findUniqueOrThrow({
        where: { id: row.messageId },
        select: { id: true, conversationId: true, connectionId: true },
      });
      const realtime = await writeWhatsAppRealtimeEvent(tx, {
        type: "whatsapp.message.send_state_changed",
        dedupeKey: `whatsapp.message.send_state_changed:${message.id}:UNKNOWN`,
        conversationId: message.conversationId,
        messageId: message.id,
        connectionId: message.connectionId,
        sendState: "UNKNOWN",
      });
      return realtime ? [realtime] : ([] as WhatsAppRealtimeEvent[]);
    });
    if (events === null) continue;
    expired += 1;
    publishWhatsAppRealtime(events);
  }
  return expired;
}

async function recoverDeferredEchoes(
  prisma: PrismaClient,
  log: Log,
  scope: { receivedBefore: Date; connectionId?: string; customerWaId?: string },
): Promise<number> {
  const deferred = await prisma.whatsAppWebhookEvent.findMany({
    where: {
      provider: "WHAPI",
      status: "RECEIVED",
      failureCode: WHATSAPP_ECHO_DEFERRED,
      receivedAt: { lt: scope.receivedBefore },
      ...(scope.connectionId ? { connectionId: scope.connectionId } : {}),
      ...(scope.customerWaId ? { customerWaId: scope.customerWaId } : {}),
    },
    orderBy: { receivedAt: "asc" },
    take: BATCH,
    select: { id: true, providerEventKey: true, connectionId: true, providerMessageId: true, payload: true, receivedAt: true },
  });
  let recovered = 0;
  for (const event of deferred) {
    if (!event.connectionId || !event.providerMessageId) continue;
    const owned = await prisma.whatsAppMessage.findFirst({
      where: { connectionId: event.connectionId, providerMessageId: event.providerMessageId },
      select: { id: true },
    });
    if (owned) {
      await releaseDeferredEchoesFor(prisma, event.connectionId, event.providerMessageId);
      recovered += 1;
      continue;
    }
    const parsed = parseWhapiWebhookBatch(event.payload, "").find(
      (item) => item.providerEventKey === event.providerEventKey,
    );
    if (!parsed) {
      await prisma.whatsAppWebhookEvent.update({
        where: { id: event.id },
        data: { status: "FAILED", failureCode: "WHATSAPP_WEBHOOK_UNSUPPORTED_EVENT" },
      });
      continue;
    }
    await materializeWhapiOutboundEcho(prisma, log, parsed, {
      connectionId: event.connectionId,
      receivedAt: event.receivedAt,
      webhookEventId: event.id,
    });
    await prisma.whatsAppWebhookEvent.updateMany({
      where: { id: event.id, status: "RECEIVED" },
      data: { status: "PROCESSED", processedAt: new Date(), failureCode: null },
    });
    recovered += 1;
  }
  return recovered;
}

/**
 * Bounded, idempotent recovery for outbound sends. Stale PENDING sends become UNKNOWN (never
 * resent), and echoes held for an in-flight send are stored once no send can claim them.
 */
export async function runWhatsAppOutboundRecoveryCycle(
  prisma: PrismaClient,
  log: Log,
  now: Date = new Date(),
): Promise<{ expiredSends: number; recoveredEchoes: number }> {
  const expiredSends = await expireStalePendingSends(prisma, now);
  const recoveredEchoes = await recoverDeferredEchoes(prisma, log, {
    receivedBefore: new Date(now.getTime() - WHATSAPP_PENDING_SEND_STALE_MS),
  });
  return { expiredSends, recoveredEchoes };
}

/** Once a conversation has no send in flight, its held echoes cannot belong to one. */
export async function flushDeferredEchoesForConversation(
  prisma: PrismaClient,
  log: Log,
  conversationId: string,
): Promise<void> {
  const conversation = await prisma.whatsAppConversation.findUnique({
    where: { id: conversationId },
    select: { connectionId: true, customerWaId: true },
  });
  if (!conversation) return;
  const inFlight = await prisma.whatsAppMessage.count({
    where: { conversationId, direction: "OUTBOUND", sendState: "PENDING" },
  });
  if (inFlight > 0) return;
  await recoverDeferredEchoes(prisma, log, {
    receivedBefore: new Date(),
    connectionId: conversation.connectionId,
    customerWaId: conversation.customerWaId,
  });
}
