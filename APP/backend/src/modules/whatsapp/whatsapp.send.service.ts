import { createHash, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { WhatsAppConnectionStatus, WhatsAppConnectionWebhookStatus, WhatsAppMessageSendState, WhatsAppProviderSessionStatus } from "@prisma/client";
import { acquireAdvisoryLock } from "src/lib/db/advisory-lock";
import { isUniqueViolation } from "src/lib/db/prisma-error";
import { withTransaction } from "src/lib/db/transaction";
import { fingerprintIdempotentPayload } from "src/lib/db/idempotency";
import {
  flushDeferredEchoesForConversation,
  releaseDeferredEchoesFor,
} from "src/modules/whatsapp/whatsapp.outbound-recovery";
import type { AuditContext } from "src/types/fastify";
import {
  WHATSAPP_AUDIT,
  WHATSAPP_CONVERSATION_LOCK_NS,
  WHATSAPP_CURRENT_STATUSES,
} from "src/modules/whatsapp/whatsapp.constants";
import { decryptWhatsAppCredential } from "src/modules/whatsapp/whatsapp.credentials";
import { outboundCredentialStillCurrent } from "src/modules/whatsapp/whapi.outbound-gate";
import {
  evaluateMessagingEligibility,
  type WhatsAppMessagingEligibility,
} from "src/modules/whatsapp/whatsapp.eligibility";
import { whatsappError } from "src/modules/whatsapp/whatsapp.errors";
import { toConversationDetail, toMessageDto } from "src/modules/whatsapp/whatsapp.mapper";
import { buildMessagePreview, isNewerConversationMessage } from "src/modules/whatsapp/whatsapp.message-type";
import { createWhatsAppProvider } from "src/modules/whatsapp/whatsapp.provider";
import { reconcileOutboundStatusEvents } from "src/modules/whatsapp/whatsapp.outbound-status";
import { assertOutboundText } from "src/modules/whatsapp/whatsapp.text";
import {
  assertTemplateParameters,
  buildTemplateSendComponents,
  renderTemplatePreview,
} from "src/modules/whatsapp/whatsapp.templates";
import { archiveWhatsAppMediaBytes } from "src/modules/whatsapp/whatsapp.media-archive";
import {
  hashMediaBytes,
  normalizeMediaCaption,
  sanitizeMediaFilename,
  sniffWhatsAppMedia,
  validateOutboundMedia,
} from "src/modules/whatsapp/whatsapp.media";
import { prepareWhatsAppVoice } from "src/modules/whatsapp/whapi.voice";
import { WHAPI_MEDIA_MAX_BYTES } from "src/modules/whatsapp/whapi.config";
import { assertDirectConversation } from "src/modules/whatsapp/whatsapp.conversation-guards";
import { resolveProviderRecipient } from "src/modules/whatsapp/whatsapp.recipient-addressing";
import { ULTRAMSG_DOCUMENT_FILENAME_MAX, ULTRAMSG_MEDIA_MAX_BYTES } from "src/modules/whatsapp/ultramsg.config";
import { writeWhatsAppRealtimeEvent } from "src/modules/whatsapp/whatsapp.realtime-outbox";
import { publishWhatsAppRealtime } from "src/modules/whatsapp/whatsapp.realtime-publisher";
import type { WhatsAppRealtimeEvent } from "src/modules/whatsapp/whatsapp.realtime";

type AuditWrite = (partial: Partial<AuditContext>) => void;

const CURRENT_STATUSES: WhatsAppConnectionStatus[] = [...WHATSAPP_CURRENT_STATUSES];

const CONVERSATION_DETAIL_SELECT = {
  id: true,
  kind: true,
  customerWaId: true,
  customerDisplayName: true,
  lastMessagePreview: true,
  lastMessageType: true,
  lastMessageAt: true,
  lastMessageId: true,
  unreadCount: true,
  lastInboundAt: true,
  lastReadAt: true,
  createdAt: true,
  connectionId: true,
  customerId: true,
  customerLinkedAt: true,
  providerChatId: true,
  customer: { select: { id: true, name: true, mobile: true, externalId: true } },
  connection: {
    select: {
      id: true,
      status: true,
      webhookStatus: true,
      displayPhoneNumber: true,
      verifiedName: true,
      credentialCiphertext: true,
      phoneNumberId: true,
      wabaId: true,
      provider: true,
      providerSessionStatus: true,
          suspendedAt: true,
    },
  },
} as const;

const MESSAGE_DTO_SELECT = {
  id: true,
  direction: true,
  messageType: true,
  textBody: true,
  caption: true,
  mediaFilename: true,
  mediaMimeType: true,
  mediaSizeBytes: true,
  providerMediaId: true,
  templateName: true,
  templateLanguage: true,
  templatePreview: true,
  displayPayload: true,
  providerOccurredAt: true,
  receivedAt: true,
  providerStatus: true,
  sendState: true,
} as const;

export function hashIdempotencyKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

function requireIdempotencyKey(raw: string | undefined): string {
  const key = raw?.trim() ?? "";
  if (key.length < 8 || key.length > 128) throw whatsappError.idempotencyKeyRequired();
  return key;
}

function throwIfCannotSend(
  eligibility: WhatsAppMessagingEligibility,
  mode: "freeform" | "template",
): void {
  if (mode === "freeform" && eligibility.canSendText) return;
  if (mode === "template" && eligibility.canSendTemplate) return;
  throwForEligibility(eligibility.reason);
}

function throwForEligibility(reason: WhatsAppMessagingEligibility["reason"]): never {
  switch (reason) {
    case "PROVIDER_NOT_CONFIGURED":
      throw whatsappError.providerNotConfigured();
    case "PROVIDER_NOT_AUTHENTICATED":
      throw whatsappError.providerNotAuthenticated();
    case "QR_REQUIRED":
      throw whatsappError.qrRequired();
    case "CONNECTION_SUSPENDED":
      throw whatsappError.connectionSuspended();
    case "NO_ACTIVE_CONNECTION":
    case "CONNECTION_INACTIVE":
      throw whatsappError.conversationConnectionInactive();
    case "WEBHOOK_NOT_ACTIVE":
      throw whatsappError.webhookNotActive();
    case "CUSTOMER_SERVICE_WINDOW_CLOSED":
      throw whatsappError.customerServiceWindowClosed();
    case "CUSTOMER_SERVICE_WINDOW_UNKNOWN":
      throw whatsappError.customerServiceWindowUnknown();
    default:
      throw whatsappError.conversationConnectionInactive();
  }
}

function eligibilityFrom(
  conversation: { connectionId: string; lastInboundAt: Date | null },
  current: {
    id: string;
    status: WhatsAppConnectionStatus;
    webhookStatus: WhatsAppConnectionWebhookStatus;
    credentialCiphertext: string | null;
    providerSessionStatus?: WhatsAppProviderSessionStatus | null;
    suspendedAt: Date | null;
  } | null,
): WhatsAppMessagingEligibility {
  const provider = createWhatsAppProvider();
  return evaluateMessagingEligibility({
    conversationConnectionId: conversation.connectionId,
    lastInboundAt: conversation.lastInboundAt,
    currentConnection: current
      ? {
          id: current.id,
          status: current.status,
          webhookStatus: current.webhookStatus,
          hasCredential: Boolean(current.credentialCiphertext),
          providerSessionStatus: current.providerSessionStatus ?? null,
          suspendedAt: current.suspendedAt,
        }
      : null,
    providerConfigured: provider.configured,
    capabilities: provider.capabilities(),
    now: new Date(),
  });
}

function routingForSend(
  current: {
    credentialCiphertext: string | null;
    phoneNumberId: string | null;
  } | null,
  conversation: { customerWaId: string; providerChatId?: string | null },
) {
  if (!current?.credentialCiphertext) throw whatsappError.conversationConnectionInactive();
  const caps = createWhatsAppProvider().capabilities();
  const recipient = resolveProviderRecipient(caps, {
    providerChatId: conversation.providerChatId,
    customerWaId: conversation.customerWaId,
  });
  if (!recipient) throw whatsappError.conversationConnectionInactive();
  if (recipient.addressing === "WA_ID" && !current.phoneNumberId) {
    throw whatsappError.conversationConnectionInactive();
  }
  return {
    toChatId: recipient.toAddress,
    phoneNumberId: current.phoneNumberId ?? "",
    credentialCiphertext: current.credentialCiphertext,
  };
}

export function createWhatsAppSendService(fastify: FastifyInstance) {
  const prisma = fastify.prisma;

  async function credentialStillAuthorized(ciphertext: string): Promise<boolean> {
    const row = await prisma.whatsAppConnection.findFirst({
      where: { status: "LINKED" },
      select: {
        provider: true,
        status: true,
        providerSessionStatus: true,
          suspendedAt: true,
        credentialCiphertext: true,
      },
    });
    return outboundCredentialStillCurrent(row, ciphertext);
  }

  async function currentOfficeConnection() {
    return prisma.whatsAppConnection.findFirst({
      where: { status: { in: CURRENT_STATUSES } },
        select: {
          id: true,
          status: true,
          webhookStatus: true,
          credentialCiphertext: true,
          phoneNumberId: true,
          wabaId: true,
          providerSessionStatus: true,
          suspendedAt: true,
        },
    });
  }

  async function eligibilityForConversation(conversation: {
    connectionId: string;
    lastInboundAt: Date | null;
    connection: { credentialCiphertext: string | null };
  }): Promise<WhatsAppMessagingEligibility> {
    const current = await currentOfficeConnection();
    return evaluateMessagingEligibility({
      conversationConnectionId: conversation.connectionId,
      lastInboundAt: conversation.lastInboundAt,
      currentConnection: current
        ? {
            id: current.id,
            status: current.status,
            webhookStatus: current.webhookStatus,
            hasCredential: Boolean(current.credentialCiphertext),
            providerSessionStatus: current.providerSessionStatus,
            suspendedAt: current.suspendedAt,
          }
        : null,
      providerConfigured: createWhatsAppProvider().configured,
      capabilities: createWhatsAppProvider().capabilities(),
      now: new Date(),
    });
  }

  async function sendText(params: {
    conversationId: string;
    text: string;
    replyToMessageId?: string;
    actorUserId: number;
    idempotencyKey: string | undefined;
    audit: AuditWrite;
  }) {
    const text = assertOutboundText(params.text);
    const idempotencyKey = requireIdempotencyKey(params.idempotencyKey);
    const keyHash = hashIdempotencyKey(idempotencyKey);
    const fingerprint = fingerprintIdempotentPayload({
      actorUserId: params.actorUserId,
      conversationId: params.conversationId,
      text,
      // Present only for replies so fingerprints of earlier plain sends stay identical.
      ...(params.replyToMessageId ? { replyToMessageId: params.replyToMessageId } : {}),
    });

    const reserved = await withTransaction(prisma, async (tx) => {
      const conversation = await tx.whatsAppConversation.findUnique({
        where: { id: params.conversationId },
        select: CONVERSATION_DETAIL_SELECT,
      });
      if (!conversation) throw whatsappError.conversationNotFound();

      await acquireAdvisoryLock(tx, WHATSAPP_CONVERSATION_LOCK_NS, conversation.id);

      const current = await tx.whatsAppConnection.findFirst({
        where: { status: { in: CURRENT_STATUSES } },
        select: {
          id: true,
          status: true,
          webhookStatus: true,
          credentialCiphertext: true,
          phoneNumberId: true,
          providerSessionStatus: true,
          suspendedAt: true,
        },
      });
      const eligibility = eligibilityFrom(conversation, current);
      if (!eligibility.canSendText) throwIfCannotSend(eligibility, "freeform");
      const routing = routingForSend(current, conversation);

      const existing = await tx.whatsAppOutboundAttempt.findUnique({
        where: {
          actorUserId_idempotencyKeyHash: {
            actorUserId: params.actorUserId,
            idempotencyKeyHash: keyHash,
          },
        },
      });
      if (existing) {
        if (existing.requestFingerprint !== fingerprint) throw whatsappError.idempotencyKeyReused();
        return { kind: "existing" as const, messageId: existing.messageId };
      }

      const submittedAt = new Date();
      const messageId = randomUUID();
      try {
        await tx.whatsAppMessage.create({
          data: {
            id: messageId,
            conversationId: conversation.id,
            connectionId: conversation.connectionId,
            direction: "OUTBOUND",
            messageType: "TEXT",
            textBody: text,
            providerMessageId: null,
            providerOccurredAt: null,
            receivedAt: submittedAt,
            providerStatus: null,
            sentByUserId: params.actorUserId,
            sendState: "PENDING",
          },
        });
        await tx.whatsAppOutboundAttempt.create({
          data: {
            messageId,
            conversationId: conversation.id,
            connectionId: conversation.connectionId,
            actorUserId: params.actorUserId,
            idempotencyKeyHash: keyHash,
            requestFingerprint: fingerprint,
            state: "PENDING",
          },
        });
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        const raced = await tx.whatsAppOutboundAttempt.findUnique({
          where: {
            actorUserId_idempotencyKeyHash: {
              actorUserId: params.actorUserId,
              idempotencyKeyHash: keyHash,
            },
          },
        });
        if (!raced) throw err;
        if (raced.requestFingerprint !== fingerprint) throw whatsappError.idempotencyKeyReused();
        return { kind: "existing" as const, messageId: raced.messageId };
      }

      const currentLast = conversation.lastMessageId
        ? await tx.whatsAppMessage.findUnique({
            where: { id: conversation.lastMessageId },
            select: { id: true, createdAt: true, providerOccurredAt: true },
          })
        : null;
      const newer = isNewerConversationMessage(
        { occurredAt: submittedAt, createdAt: submittedAt, id: messageId },
        currentLast
          ? {
              occurredAt: currentLast.providerOccurredAt ?? currentLast.createdAt,
              createdAt: currentLast.createdAt,
              id: currentLast.id,
            }
          : null,
      );
      if (newer) {
        await tx.whatsAppConversation.update({
          where: { id: conversation.id },
          data: {
            lastMessageId: messageId,
            lastMessageAt: submittedAt,
            lastMessagePreview: buildMessagePreview("TEXT", text),
            lastMessageType: "TEXT",
            lastOutboundAt: submittedAt,
          },
        });
      } else {
        await tx.whatsAppConversation.update({
          where: { id: conversation.id },
          data: { lastOutboundAt: submittedAt },
        });
      }

      const createdEvent = await writeWhatsAppRealtimeEvent(tx, {
        type: "whatsapp.message.outbound_created",
        dedupeKey: `whatsapp.message.outbound_created:${messageId}`,
        conversationId: conversation.id,
        messageId,
        connectionId: conversation.connectionId,
      });

      return {
        kind: "created" as const,
        messageId,
        connectionId: conversation.connectionId,
        phoneNumberId: routing.phoneNumberId,
        credentialCiphertext: routing.credentialCiphertext,
        customerWaId: routing.toChatId,
        events: createdEvent ? [createdEvent] : [],
      };
    });

    if (reserved.kind === "existing") {
      return loadSendResult(reserved.messageId, params.conversationId);
    }

    publishWhatsAppRealtime(reserved.events);

    params.audit({
      action: WHATSAPP_AUDIT.MESSAGE_SEND_ATTEMPTED,
      entityType: "WhatsAppMessage",
      entityId: reserved.messageId,
      metadata: {
        conversationId: params.conversationId,
        connectionId: reserved.connectionId,
        sendState: "PENDING",
      },
    });

    fastify.log.info(
      {
        messageId: reserved.messageId,
        conversationId: params.conversationId,
        connectionId: reserved.connectionId,
        sendState: "PENDING",
      },
      "whatsapp outbound send attempted",
    );

    const provider = createWhatsAppProvider();
    if (!provider.configured) {
      await completeAttempt(reserved.messageId, "FAILED", null, "WHATSAPP_PROVIDER_NOT_CONFIGURED");
      params.audit({
        action: WHATSAPP_AUDIT.MESSAGE_SEND_FAILED,
        entityType: "WhatsAppMessage",
        entityId: reserved.messageId,
        metadata: {
          conversationId: params.conversationId,
          connectionId: reserved.connectionId,
          sendState: "FAILED",
        },
      });
      return loadSendResult(reserved.messageId, params.conversationId);
    }

    let accessToken: string;
    try {
      accessToken = decryptWhatsAppCredential(reserved.credentialCiphertext);
    } catch {
      await completeAttempt(reserved.messageId, "FAILED", null, "WHATSAPP_SEND_AUTH_FAILED");
      params.audit({
        action: WHATSAPP_AUDIT.MESSAGE_SEND_FAILED,
        entityType: "WhatsAppMessage",
        entityId: reserved.messageId,
        metadata: {
          conversationId: params.conversationId,
          connectionId: reserved.connectionId,
          sendState: "FAILED",
        },
      });
      return loadSendResult(reserved.messageId, params.conversationId);
    }

    if (!(await credentialStillAuthorized(reserved.credentialCiphertext))) {
      await completeAttempt(reserved.messageId, "FAILED", null, "WHATSAPP_PROVIDER_NOT_AUTHENTICATED");
      params.audit({
        action: WHATSAPP_AUDIT.MESSAGE_SEND_FAILED,
        entityType: "WhatsAppMessage",
        entityId: reserved.messageId,
        metadata: {
          conversationId: params.conversationId,
          connectionId: reserved.connectionId,
          sendState: "FAILED",
        },
      });
      return loadSendResult(reserved.messageId, params.conversationId);
    }

    let quotedProviderMessageId: string | undefined;
    if (params.replyToMessageId) {
      const replyRow = await prisma.whatsAppMessage.findFirst({
        where: { id: params.replyToMessageId, conversationId: params.conversationId },
        select: { providerMessageId: true },
      });
      quotedProviderMessageId = replyRow?.providerMessageId?.trim() || undefined;
    }

    const sent = await provider.sendTextMessage({
      accessToken,
      phoneNumberId: reserved.phoneNumberId,
      toWaId: reserved.customerWaId,
      text,
      quotedProviderMessageId,
    });

    if (!sent.ok) {
      const state: WhatsAppMessageSendState = sent.code === "SEND_UNKNOWN" ? "UNKNOWN" : "FAILED";
      await completeAttempt(reserved.messageId, state, null, sent.providerErrorCode ?? sent.code);
      params.audit({
        action: WHATSAPP_AUDIT.MESSAGE_SEND_FAILED,
        entityType: "WhatsAppMessage",
        entityId: reserved.messageId,
        metadata: {
          conversationId: params.conversationId,
          connectionId: reserved.connectionId,
          sendState: state,
        },
      });
      fastify.log.info(
        {
          messageId: reserved.messageId,
          conversationId: params.conversationId,
          connectionId: reserved.connectionId,
          sendState: state,
          providerErrorCode: sent.providerErrorCode ?? sent.code,
        },
        "whatsapp outbound send finished",
      );
      return loadSendResult(reserved.messageId, params.conversationId);
    }

    await completeAttempt(reserved.messageId, "ACCEPTED", sent.value.providerMessageId, null);
    const statusEvents = await reconcileOutboundStatusEvents(prisma, {
      connectionId: reserved.connectionId,
      providerMessageId: sent.value.providerMessageId,
    });
    publishWhatsAppRealtime(statusEvents);
    params.audit({
      action: WHATSAPP_AUDIT.MESSAGE_SEND_ACCEPTED,
      entityType: "WhatsAppMessage",
      entityId: reserved.messageId,
      metadata: {
        conversationId: params.conversationId,
        connectionId: reserved.connectionId,
        sendState: "ACCEPTED",
        providerMessageId: sent.value.providerMessageId,
      },
    });
    fastify.log.info(
      {
        messageId: reserved.messageId,
        conversationId: params.conversationId,
        connectionId: reserved.connectionId,
        sendState: "ACCEPTED",
        providerMessageId: sent.value.providerMessageId,
      },
      "whatsapp outbound send finished",
    );

    return loadSendResult(reserved.messageId, params.conversationId);
  }

  async function completeAttempt(
    messageId: string,
    state: WhatsAppMessageSendState,
    providerMessageId: string | null,
    safeProviderErrorCode: string | null,
  ) {
    let conversationId: string | null = null;
    let connectionId: string | null = null;
    let claimedProviderId = false;
    const complete = () => withTransaction(prisma, async (tx) => {
      await tx.whatsAppOutboundAttempt.update({
        where: { messageId },
        data: {
          state,
          providerMessageId,
          safeProviderErrorCode,
          completedAt: new Date(),
        },
      });
      const owner = await tx.whatsAppMessage.findUniqueOrThrow({
        where: { id: messageId },
        select: { connectionId: true },
      });
      const holder = providerMessageId
        ? await tx.whatsAppMessage.findFirst({
            where: { connectionId: owner.connectionId, providerMessageId, NOT: { id: messageId } },
            select: { id: true },
          })
        : null;
      if (holder) {
        fastify.log.warn(
          { messageId, holderMessageId: holder.id },
          "whatsapp send result already stored from an echo; provider id left on the echo row",
        );
      }
      claimedProviderId = Boolean(providerMessageId) && !holder;
      const message = await tx.whatsAppMessage.update({
        where: { id: messageId },
        data: {
          sendState: state,
          ...(claimedProviderId && providerMessageId ? { providerMessageId } : {}),
        },
        select: { id: true, conversationId: true, connectionId: true },
      });
      conversationId = message.conversationId;
      connectionId = message.connectionId;
      const sendState =
        state === "PENDING" || state === "ACCEPTED" || state === "FAILED" || state === "UNKNOWN"
          ? state
          : undefined;
      const realtime = await writeWhatsAppRealtimeEvent(tx, {
        type: "whatsapp.message.send_state_changed",
        dedupeKey: `whatsapp.message.send_state_changed:${message.id}:${state}`,
        conversationId: message.conversationId,
        messageId: message.id,
        connectionId: message.connectionId,
        sendState,
      });
      return realtime ? [realtime] : ([] as WhatsAppRealtimeEvent[]);
    });
    let events: WhatsAppRealtimeEvent[];
    try {
      events = await complete();
    } catch (err) {
      // An echo stored the same provider id between the check and the write.
      if (!isUniqueViolation(err)) throw err;
      events = await complete();
    }
    publishWhatsAppRealtime(events);
    try {
      if (claimedProviderId && providerMessageId && connectionId) {
        await releaseDeferredEchoesFor(prisma, connectionId, providerMessageId);
      }
      if (conversationId) await flushDeferredEchoesForConversation(prisma, fastify.log, conversationId);
    } catch (err) {
      fastify.log.warn({ err, messageId }, "whatsapp deferred echo follow-up skipped");
    }
  }

  async function loadSendResult(messageId: string, conversationId: string) {
    const [message, conversation] = await Promise.all([
      prisma.whatsAppMessage.findUniqueOrThrow({
        where: { id: messageId },
        select: MESSAGE_DTO_SELECT,
      }),
      prisma.whatsAppConversation.findUniqueOrThrow({
        where: { id: conversationId },
        select: CONVERSATION_DETAIL_SELECT,
      }),
    ]);
    const eligibility = await eligibilityForConversation(conversation);
    return {
      message: toMessageDto(message),
      conversation: toConversationDetail(conversation, eligibility),
    };
  }

  async function sendTemplate(params: {
    conversationId: string;
    name: string;
    language: string;
    headerParameters: string[];
    bodyParameters: string[];
    actorUserId: number;
    idempotencyKey: string | undefined;
    audit: AuditWrite;
  }) {
    const idempotencyKey = requireIdempotencyKey(params.idempotencyKey);
    const keyHash = hashIdempotencyKey(idempotencyKey);
    const fingerprint = fingerprintIdempotentPayload({
      actorUserId: params.actorUserId,
      conversationId: params.conversationId,
      kind: "TEMPLATE",
      name: params.name,
      language: params.language,
      headerParameters: params.headerParameters,
      bodyParameters: params.bodyParameters,
    });

    const current = await currentOfficeConnection();
    const conversation = await prisma.whatsAppConversation.findUnique({
      where: { id: params.conversationId },
      select: CONVERSATION_DETAIL_SELECT,
    });
    if (!conversation) throw whatsappError.conversationNotFound();
    assertDirectConversation(conversation);
    const eligibility = eligibilityFrom(conversation, current);
    throwIfCannotSend(eligibility, "template");
    if (!current?.phoneNumberId || !current.credentialCiphertext || !current.wabaId) {
      throw whatsappError.conversationConnectionInactive();
    }

    const provider = createWhatsAppProvider();
    let accessToken: string;
    try {
      accessToken = decryptWhatsAppCredential(current.credentialCiphertext);
    } catch {
      throw whatsappError.sendAuthFailed();
    }
    const listed = await provider.listMessageTemplates(accessToken, current.wabaId);
    if (!listed.ok) {
      if (listed.code === "NOT_CONFIGURED") throw whatsappError.providerNotConfigured();
      throw whatsappError.templateNotFound();
    }
    const template = listed.value.find(
      (item) => item.name === params.name && item.language === params.language,
    );
    if (!template) throw whatsappError.templateNotFound();
    if (!template.sendable) throw whatsappError.templateNotApproved();
    try {
      assertTemplateParameters(template, params.headerParameters, params.bodyParameters);
    } catch {
      throw whatsappError.templateParametersInvalid();
    }
    const components = buildTemplateSendComponents({
      template,
      headerParameters: params.headerParameters,
      bodyParameters: params.bodyParameters,
    });
    const preview = renderTemplatePreview(
      template.bodyText,
      template.headerText,
      template.footerText,
      params.headerParameters,
      params.bodyParameters,
    );

    const reserved = await withTransaction(prisma, async (tx) => {
      await acquireAdvisoryLock(tx, WHATSAPP_CONVERSATION_LOCK_NS, conversation.id);
      const existing = await tx.whatsAppOutboundAttempt.findUnique({
        where: {
          actorUserId_idempotencyKeyHash: {
            actorUserId: params.actorUserId,
            idempotencyKeyHash: keyHash,
          },
        },
      });
      if (existing) {
        if (existing.requestFingerprint !== fingerprint) throw whatsappError.idempotencyKeyReused();
        return { kind: "existing" as const, messageId: existing.messageId };
      }
      const submittedAt = new Date();
      const messageId = randomUUID();
      try {
        await tx.whatsAppMessage.create({
          data: {
            id: messageId,
            conversationId: conversation.id,
            connectionId: conversation.connectionId,
            direction: "OUTBOUND",
            messageType: "TEMPLATE",
            textBody: preview || null,
            templateName: template.name,
            templateLanguage: template.language,
            templatePreview: preview || null,
            providerMessageId: null,
            providerOccurredAt: null,
            receivedAt: submittedAt,
            providerStatus: null,
            sentByUserId: params.actorUserId,
            sendState: "PENDING",
          },
        });
        await tx.whatsAppOutboundAttempt.create({
          data: {
            messageId,
            conversationId: conversation.id,
            connectionId: conversation.connectionId,
            actorUserId: params.actorUserId,
            idempotencyKeyHash: keyHash,
            requestFingerprint: fingerprint,
            state: "PENDING",
          },
        });
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        const raced = await tx.whatsAppOutboundAttempt.findUnique({
          where: {
            actorUserId_idempotencyKeyHash: {
              actorUserId: params.actorUserId,
              idempotencyKeyHash: keyHash,
            },
          },
        });
        if (!raced) throw err;
        if (raced.requestFingerprint !== fingerprint) throw whatsappError.idempotencyKeyReused();
        return { kind: "existing" as const, messageId: raced.messageId };
      }
      const currentLast = conversation.lastMessageId
        ? await tx.whatsAppMessage.findUnique({
            where: { id: conversation.lastMessageId },
            select: { id: true, createdAt: true, providerOccurredAt: true },
          })
        : null;
      const newer = isNewerConversationMessage(
        { occurredAt: submittedAt, createdAt: submittedAt, id: messageId },
        currentLast
          ? {
              occurredAt: currentLast.providerOccurredAt ?? currentLast.createdAt,
              createdAt: currentLast.createdAt,
              id: currentLast.id,
            }
          : null,
      );
      if (newer) {
        await tx.whatsAppConversation.update({
          where: { id: conversation.id },
          data: {
            lastMessageId: messageId,
            lastMessageAt: submittedAt,
            lastMessagePreview: buildMessagePreview("TEMPLATE", null, { templatePreview: preview }),
            lastMessageType: "TEMPLATE",
            lastOutboundAt: submittedAt,
          },
        });
      } else {
        await tx.whatsAppConversation.update({
          where: { id: conversation.id },
          data: { lastOutboundAt: submittedAt },
        });
      }
      const createdEvent = await writeWhatsAppRealtimeEvent(tx, {
        type: "whatsapp.message.outbound_created",
        dedupeKey: `whatsapp.message.outbound_created:${messageId}`,
        conversationId: conversation.id,
        messageId,
        connectionId: conversation.connectionId,
      });
      return {
        kind: "created" as const,
        messageId,
        events: createdEvent ? [createdEvent] : [],
      };
    });

    if (reserved.kind === "existing") {
      return loadSendResult(reserved.messageId, params.conversationId);
    }
    publishWhatsAppRealtime(reserved.events);
    params.audit({
      action: WHATSAPP_AUDIT.MESSAGE_SEND_ATTEMPTED,
      entityType: "WhatsAppMessage",
      entityId: reserved.messageId,
      metadata: { conversationId: params.conversationId, sendState: "PENDING" },
    });

    if (!(await credentialStillAuthorized(current.credentialCiphertext))) {
      await completeAttempt(reserved.messageId, "FAILED", null, "WHATSAPP_PROVIDER_NOT_AUTHENTICATED");
      params.audit({
        action: WHATSAPP_AUDIT.MESSAGE_SEND_FAILED,
        entityType: "WhatsAppMessage",
        entityId: reserved.messageId,
        metadata: { conversationId: params.conversationId, sendState: "FAILED" },
      });
      return loadSendResult(reserved.messageId, params.conversationId);
    }

    const sent = await provider.sendTemplateMessage({
      accessToken,
      phoneNumberId: current.phoneNumberId,
      toWaId: conversation.customerWaId,
      name: template.name,
      language: template.language,
      components,
    });
    if (!sent.ok) {
      const state: WhatsAppMessageSendState = sent.code === "SEND_UNKNOWN" ? "UNKNOWN" : "FAILED";
      await completeAttempt(reserved.messageId, state, null, sent.providerErrorCode ?? sent.code);
      params.audit({
        action: WHATSAPP_AUDIT.MESSAGE_SEND_FAILED,
        entityType: "WhatsAppMessage",
        entityId: reserved.messageId,
        metadata: { conversationId: params.conversationId, sendState: state },
      });
      return loadSendResult(reserved.messageId, params.conversationId);
    }
    await completeAttempt(reserved.messageId, "ACCEPTED", sent.value.providerMessageId, null);
    const statusEvents = await reconcileOutboundStatusEvents(prisma, {
      connectionId: conversation.connectionId,
      providerMessageId: sent.value.providerMessageId,
    });
    publishWhatsAppRealtime(statusEvents);
    params.audit({
      action: WHATSAPP_AUDIT.MESSAGE_SEND_ACCEPTED,
      entityType: "WhatsAppMessage",
      entityId: reserved.messageId,
      metadata: {
        conversationId: params.conversationId,
        sendState: "ACCEPTED",
        providerMessageId: sent.value.providerMessageId,
      },
    });
    return loadSendResult(reserved.messageId, params.conversationId);
  }

  async function sendMedia(params: {
    conversationId: string;
    bytes: Buffer;
    declaredMime: string;
    filename: string;
    requestedKind: string;
    caption: string | null;
    actorUserId: number;
    idempotencyKey: string | undefined;
    audit: AuditWrite;
  }) {
    const voiceRequested = params.requestedKind === "VOICE";
    const stickerRequested = params.requestedKind === "STICKER";
    let outboundBytes = params.bytes;
    let deliveryVoice = false;
    let deliverySticker = false;
    let validated: { kind: "IMAGE" | "DOCUMENT" | "AUDIO" | "VIDEO"; mimeType: string };
    if (voiceRequested) {
      const prepared = await prepareWhatsAppVoice(params.bytes, params.declaredMime);
      outboundBytes = prepared.bytes;
      validated = { kind: "AUDIO", mimeType: prepared.mimeType };
      deliveryVoice = true;
    } else if (stickerRequested) {
      const sniffed = sniffWhatsAppMedia(params.bytes);
      const declared = params.declaredMime.split(";")[0]?.trim().toLowerCase() ?? "";
      if (sniffed !== "image/webp" || (declared && declared !== "image/webp")) {
        throw whatsappError.mediaInvalidType();
      }
      if (params.bytes.length > WHAPI_MEDIA_MAX_BYTES.IMAGE) throw whatsappError.mediaTooLarge();
      validated = { kind: "IMAGE", mimeType: "image/webp" };
      deliverySticker = true;
    } else {
      validated = validateOutboundMedia({
        bytes: params.bytes,
        declaredMime: params.declaredMime,
        requestedKind: params.requestedKind,
        providerMaxBytes: createWhatsAppProvider().capabilities().supportsDirectOutboundMedia
          ? ULTRAMSG_MEDIA_MAX_BYTES
          : undefined,
      });
    }
    const caption = normalizeMediaCaption(validated.kind, params.caption);
    const filename = sanitizeMediaFilename(
      params.filename,
      createWhatsAppProvider().capabilities().supportsDirectOutboundMedia
        ? ULTRAMSG_DOCUMENT_FILENAME_MAX
        : 180,
    );
    const contentHash = hashMediaBytes(outboundBytes);
    const idempotencyKey = requireIdempotencyKey(params.idempotencyKey);
    const keyHash = hashIdempotencyKey(idempotencyKey);
    const fingerprint = fingerprintIdempotentPayload({
      actorUserId: params.actorUserId,
      conversationId: params.conversationId,
      kind: deliveryVoice ? "VOICE" : deliverySticker ? "STICKER" : validated.kind,
      contentHash,
      caption,
    });

    const reserved = await withTransaction(prisma, async (tx) => {
      const conversation = await tx.whatsAppConversation.findUnique({
        where: { id: params.conversationId },
        select: CONVERSATION_DETAIL_SELECT,
      });
      if (!conversation) throw whatsappError.conversationNotFound();
      await acquireAdvisoryLock(tx, WHATSAPP_CONVERSATION_LOCK_NS, conversation.id);
      const current = await tx.whatsAppConnection.findFirst({
        where: { status: { in: CURRENT_STATUSES } },
        select: {
          id: true,
          status: true,
          webhookStatus: true,
          credentialCiphertext: true,
          phoneNumberId: true,
          providerSessionStatus: true,
          suspendedAt: true,
        },
      });
      const eligibility = eligibilityFrom(conversation, current);
      throwIfCannotSend(eligibility, "freeform");
      const routing = routingForSend(current, conversation);
      const existing = await tx.whatsAppOutboundAttempt.findUnique({
        where: {
          actorUserId_idempotencyKeyHash: {
            actorUserId: params.actorUserId,
            idempotencyKeyHash: keyHash,
          },
        },
      });
      if (existing) {
        if (existing.requestFingerprint !== fingerprint) throw whatsappError.idempotencyKeyReused();
        return { kind: "existing" as const, messageId: existing.messageId };
      }
      const submittedAt = new Date();
      const messageId = randomUUID();
      try {
        await tx.whatsAppMessage.create({
          data: {
            id: messageId,
            conversationId: conversation.id,
            connectionId: conversation.connectionId,
            direction: "OUTBOUND",
            messageType: deliverySticker ? "STICKER" : validated.kind,
            caption: deliveryVoice ? null : caption,
            mediaFilename: filename,
            mediaMimeType: validated.mimeType,
            mediaSizeBytes: outboundBytes.length,
            displayPayload: deliveryVoice ? { whapi: { voice: true } } : undefined,
            providerMessageId: null,
            providerOccurredAt: null,
            receivedAt: submittedAt,
            providerStatus: null,
            sentByUserId: params.actorUserId,
            sendState: "PENDING",
          },
        });
        await tx.whatsAppOutboundAttempt.create({
          data: {
            messageId,
            conversationId: conversation.id,
            connectionId: conversation.connectionId,
            actorUserId: params.actorUserId,
            idempotencyKeyHash: keyHash,
            requestFingerprint: fingerprint,
            state: "PENDING",
          },
        });
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        const raced = await tx.whatsAppOutboundAttempt.findUnique({
          where: {
            actorUserId_idempotencyKeyHash: {
              actorUserId: params.actorUserId,
              idempotencyKeyHash: keyHash,
            },
          },
        });
        if (!raced) throw err;
        if (raced.requestFingerprint !== fingerprint) throw whatsappError.idempotencyKeyReused();
        return { kind: "existing" as const, messageId: raced.messageId };
      }
      const currentLast = conversation.lastMessageId
        ? await tx.whatsAppMessage.findUnique({
            where: { id: conversation.lastMessageId },
            select: { id: true, createdAt: true, providerOccurredAt: true },
          })
        : null;
      const newer = isNewerConversationMessage(
        { occurredAt: submittedAt, createdAt: submittedAt, id: messageId },
        currentLast
          ? {
              occurredAt: currentLast.providerOccurredAt ?? currentLast.createdAt,
              createdAt: currentLast.createdAt,
              id: currentLast.id,
            }
          : null,
      );
      await tx.whatsAppConversation.update({
        where: { id: conversation.id },
        data: {
          lastOutboundAt: submittedAt,
          ...(newer
            ? {
                lastMessageId: messageId,
                lastMessageAt: submittedAt,
                lastMessagePreview: buildMessagePreview(validated.kind, null, { caption }),
                lastMessageType: validated.kind,
              }
            : {}),
        },
      });
      const createdEvent = await writeWhatsAppRealtimeEvent(tx, {
        type: "whatsapp.message.outbound_created",
        dedupeKey: `whatsapp.message.outbound_created:${messageId}`,
        conversationId: conversation.id,
        messageId,
        connectionId: conversation.connectionId,
      });
      return {
        kind: "created" as const,
        messageId,
        connectionId: conversation.connectionId,
        phoneNumberId: routing.phoneNumberId,
        credentialCiphertext: routing.credentialCiphertext,
        customerWaId: routing.toChatId,
        events: createdEvent ? [createdEvent] : [],
      };
    });

    if (reserved.kind === "existing") {
      return loadSendResult(reserved.messageId, params.conversationId);
    }
    publishWhatsAppRealtime(reserved.events);
    params.audit({
      action: WHATSAPP_AUDIT.MESSAGE_SEND_ATTEMPTED,
      entityType: "WhatsAppMessage",
      entityId: reserved.messageId,
      metadata: { conversationId: params.conversationId, sendState: "PENDING" },
    });

    const provider = createWhatsAppProvider();
    let accessToken: string;
    try {
      accessToken = decryptWhatsAppCredential(reserved.credentialCiphertext);
    } catch {
      await completeAttempt(reserved.messageId, "FAILED", null, "WHATSAPP_SEND_AUTH_FAILED");
      return loadSendResult(reserved.messageId, params.conversationId);
    }
    if (!(await credentialStillAuthorized(reserved.credentialCiphertext))) {
      await completeAttempt(reserved.messageId, "FAILED", null, "WHATSAPP_PROVIDER_NOT_AUTHENTICATED");
      params.audit({
        action: WHATSAPP_AUDIT.MESSAGE_SEND_FAILED,
        entityType: "WhatsAppMessage",
        entityId: reserved.messageId,
        metadata: { conversationId: params.conversationId, sendState: "FAILED" },
      });
      return loadSendResult(reserved.messageId, params.conversationId);
    }
    const sent = await provider.sendOutboundMedia({
      accessToken,
      phoneNumberId: reserved.phoneNumberId,
      toChatId: reserved.customerWaId,
      kind: validated.kind,
      bytes: outboundBytes,
      mimeType: validated.mimeType,
      filename,
      caption: caption ?? undefined,
      voice: deliveryVoice,
      sticker: deliverySticker,
    });
    if (!sent.ok) {
      const state: WhatsAppMessageSendState = sent.code === "SEND_UNKNOWN" ? "UNKNOWN" : "FAILED";
      await completeAttempt(reserved.messageId, state, null, sent.providerErrorCode ?? sent.code);
      params.audit({
        action: WHATSAPP_AUDIT.MESSAGE_SEND_FAILED,
        entityType: "WhatsAppMessage",
        entityId: reserved.messageId,
        metadata: { conversationId: params.conversationId, sendState: state },
      });
      return loadSendResult(reserved.messageId, params.conversationId);
    }
    await completeAttempt(reserved.messageId, "ACCEPTED", sent.value.providerMessageId, null);
    await archiveWhatsAppMediaBytes(prisma, reserved.messageId, outboundBytes, deliveryVoice).catch((err) => {
      fastify.log.warn({ err, messageId: reserved.messageId }, "whatsapp outbound media archive skipped");
    });
    const statusEvents = await reconcileOutboundStatusEvents(prisma, {
      connectionId: reserved.connectionId,
      providerMessageId: sent.value.providerMessageId,
    });
    publishWhatsAppRealtime(statusEvents);
    params.audit({
      action: WHATSAPP_AUDIT.MESSAGE_SEND_ACCEPTED,
      entityType: "WhatsAppMessage",
      entityId: reserved.messageId,
      metadata: {
        conversationId: params.conversationId,
        sendState: "ACCEPTED",
        providerMessageId: sent.value.providerMessageId,
      },
    });
    return loadSendResult(reserved.messageId, params.conversationId);
  }

  return { sendText, sendTemplate, sendMedia, eligibilityForConversation };
}

export type WhatsAppSendService = ReturnType<typeof createWhatsAppSendService>;
