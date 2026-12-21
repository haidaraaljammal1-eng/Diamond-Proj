import { z } from "zod";
import { PaginationQuerySchema } from "src/lib/http/pagination";
import { WHATSAPP_TEXT_BODY_MAX } from "src/modules/whatsapp/whatsapp.constants";

const metaId = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[0-9]+$/, "Must be a Meta numeric id");

export const WhatsAppConnectionStatusSchema = z.enum([
  "DISCONNECTED",
  "LINKING",
  "LINKED",
  "REAUTH_REQUIRED",
  "ERROR",
]);

export const WhatsAppWebhookStatusSchema = z.enum([
  "NOT_CONFIGURED",
  "PENDING",
  "ACTIVE",
  "ERROR",
]);

export const WhatsAppConnectedBySchema = z
  .object({
    id: z.number().int(),
    name: z.string().nullable(),
  })
  .nullable();

export const WhatsAppCapabilitySchema = z.object({
  provider: z.enum(["META_CLOUD", "ULTRAMSG", "WHAPI"]),
  supportsQrAuthentication: z.boolean(),
  supportsDirectOutboundMedia: z.boolean(),
  recipientAddressing: z.enum(["WA_ID", "PROVIDER_CHAT_ID"]),
  supportsEmbeddedSignup: z.boolean(),
  supportsFreeText: z.boolean(),
  supportsTemplates: z.boolean(),
  requiresCustomerServiceWindow: z.boolean(),
  supportsImage: z.boolean(),
  supportsDocument: z.boolean(),
  supportsAudio: z.boolean(),
  supportsVideo: z.boolean(),
  supportsProviderReadReceipt: z.boolean(),
  supportsWebhookReceived: z.boolean(),
  supportsWebhookCreate: z.boolean(),
  supportsWebhookAck: z.boolean(),
});

export const WhatsAppProviderSessionStatusSchema = z.enum([
  "INITIALIZING",
  "QR_REQUIRED",
  "RETRYING",
  "LOADING",
  "AUTHENTICATED",
  "DISCONNECTED",
  "STANDBY",
  "UNKNOWN",
]);

export const WhatsAppConnectionSchema = z.object({
  status: WhatsAppConnectionStatusSchema,
  provider: z.enum(["META_CLOUD_API", "ULTRAMSG", "WHAPI"]),
  displayPhoneNumber: z.string().nullable(),
  verifiedName: z.string().nullable(),
  businessAccountName: z.string().nullable(),
  connectedAt: z.date().nullable(),
  connectedBy: WhatsAppConnectedBySchema,
  lastValidatedAt: z.date().nullable(),
  webhookStatus: WhatsAppWebhookStatusSchema,
  lastWebhookAt: z.date().nullable(),
  webhookVerifiedAt: z.date().nullable(),
  /**
   * NOT_CONFIGURED / ERROR mirror webhookStatus. CONFIGURED_UNVERIFIED: saved but the exact
   * Diamond hook was never read back. VERIFIED_AWAITING_FIRST_EVENT: read back, no authenticated
   * webhook received since. RECEIVING: an authenticated webhook arrived after verification.
   */
  webhookDelivery: z.enum([
    "NOT_CONFIGURED",
    "CONFIGURED_UNVERIFIED",
    "VERIFIED_AWAITING_FIRST_EVENT",
    "RECEIVING",
    "ERROR",
  ]),
  providerSessionStatus: WhatsAppProviderSessionStatusSchema.nullable(),
  suspended: z.boolean(),
  suspendedAt: z.date().nullable(),
  suspendedReason: z.string().nullable(),
  capabilities: WhatsAppCapabilitySchema,
  /** Effective outbound upload limit per kind (bytes); the backend enforces the same values. */
  mediaUploadMaxBytes: z.object({
    IMAGE: z.number().int(),
    DOCUMENT: z.number().int(),
    AUDIO: z.number().int(),
    VIDEO: z.number().int(),
  }),
});

export const WhatsAppQrSchema = z.object({
  imageDataUrl: z.string().nullable(),
  qrCode: z.string().nullable(),
});

export const WhatsAppConnectionAttemptStartSchema = z.object({
  attemptId: z.string().uuid(),
  state: z.string(),
  expiresAt: z.date(),
  provider: z.literal("META_CLOUD_API"),
  bootstrap: z.object({
    appId: z.string().nullable(),
    graphApiVersion: z.string(),
    configId: z.string().nullable(),
  }),
});

export const WhatsAppGrantedChoiceSchema = z.object({
  wabaId: z.string(),
  businessName: z.string().nullable(),
  phoneNumberId: z.string(),
  displayPhoneNumber: z.string(),
  verifiedName: z.string().nullable(),
});

export const WhatsAppAuthorizeResponseSchema = z.object({
  attemptId: z.string().uuid(),
  choices: z.array(WhatsAppGrantedChoiceSchema),
});

export const WhatsAppWhapiConfigureBodySchema = z
  .object({
    token: z.string().trim().min(8).max(4096),
    channelId: z.string().trim().min(1).max(128),
  })
  .strict();

export type WhatsAppWhapiConfigureBody = z.infer<typeof WhatsAppWhapiConfigureBodySchema>;

export const WhatsAppAuthorizeBodySchema = z.object({
  authorizationCode: z
    .string()
    .trim()
    .min(1)
    .max(4096)
    .describe("Single-use Meta authorization code. Exchanged server-side. Never logged."),
  state: z
    .string()
    .trim()
    .min(1)
    .max(512)
    .describe("One-time connection state returned when the attempt was created."),
});

export const WhatsAppSelectBodySchema = z.object({
  wabaId: metaId,
  phoneNumberId: metaId,
});

export type WhatsAppConnectionDto = z.infer<typeof WhatsAppConnectionSchema>;
export type WhatsAppAuthorizeBody = z.infer<typeof WhatsAppAuthorizeBodySchema>;
export type WhatsAppSelectBody = z.infer<typeof WhatsAppSelectBodySchema>;

export const WhatsAppMessageTypeSchema = z.enum([
  "TEXT",
  "IMAGE",
  "DOCUMENT",
  "AUDIO",
  "VIDEO",
  "LOCATION",
  "CONTACTS",
  "INTERACTIVE",
  "REACTION",
  "STICKER",
  "TEMPLATE",
  "UNKNOWN",
]);

export const WhatsAppMessageDirectionSchema = z.enum(["INBOUND", "OUTBOUND"]);

export const WhatsAppMessageProviderStatusSchema = z.enum([
  "PENDING",
  "SENT",
  "DELIVERED",
  "READ",
  "FAILED",
]);

export const WhatsAppConversationConnectionSchema = z.object({
  displayPhoneNumber: z.string().nullable(),
  verifiedName: z.string().nullable(),
});

export const WhatsAppConversationKindSchema = z.enum(["DIRECT", "GROUP"]);

export const WhatsAppConversationListItemSchema = z.object({
  id: z.string().uuid(),
  kind: WhatsAppConversationKindSchema,
  customerWaId: z.string(),
  customerDisplayName: z.string().nullable(),
  displayTitle: z.string(),
  hasAvatar: z.boolean(),
  lastMessagePreview: z.string().nullable(),
  lastMessageType: WhatsAppMessageTypeSchema.nullable(),
  lastMessageAt: z.date().nullable(),
  unreadCount: z.number().int().nonnegative(),
  lastInboundAt: z.date().nullable(),
  customerLinked: z.boolean(),
  connection: WhatsAppConversationConnectionSchema,
});

export const WhatsAppLinkedCustomerSchema = z
  .object({
    id: z.number().int(),
    name: z.string(),
    mobile: z.string().nullable(),
    externalId: z.string().nullable(),
  })
  .nullable();

export const WhatsAppConversationDetailSchema = WhatsAppConversationListItemSchema.extend({
  lastReadAt: z.date().nullable(),
  createdAt: z.date(),
  customerLink: z.object({
    linked: z.boolean(),
    customer: WhatsAppLinkedCustomerSchema,
    linkedAt: z.date().nullable(),
  }),
  messagingEligibility: z.object({
    canSendText: z.boolean(),
    canSendMedia: z.boolean(),
    canSendTemplate: z.boolean(),
    reason: z.enum([
      "READY",
      "NO_ACTIVE_CONNECTION",
      "CONNECTION_INACTIVE",
      "WEBHOOK_NOT_ACTIVE",
      "CUSTOMER_SERVICE_WINDOW_CLOSED",
      "CUSTOMER_SERVICE_WINDOW_UNKNOWN",
      "PROVIDER_NOT_CONFIGURED",
      "PROVIDER_NOT_AUTHENTICATED",
      "QR_REQUIRED",
      "CONNECTION_SUSPENDED",
    ]),
    windowExpiresAt: z.date().nullable(),
  }),
});

export const WhatsAppMessageSendStateSchema = z.enum([
  "PENDING",
  "ACCEPTED",
  "FAILED",
  "UNKNOWN",
]);

export const WhatsAppMessageSchema = z.object({
  id: z.string().uuid(),
  direction: WhatsAppMessageDirectionSchema,
  messageType: WhatsAppMessageTypeSchema,
  textBody: z.string().nullable(),
  caption: z.string().nullable(),
  mediaFilename: z.string().nullable(),
  mediaMimeType: z.string().nullable(),
  mediaSizeBytes: z.number().int().nullable(),
  hasProtectedMedia: z.boolean(),
  mediaExpired: z.boolean(),
  voiceNote: z.boolean(),
  templateName: z.string().nullable(),
  templateLanguage: z.string().nullable(),
  templatePreview: z.string().nullable(),
  location: z
    .object({
      latitude: z.number().nullable(),
      longitude: z.number().nullable(),
      name: z.string().nullable(),
      address: z.string().nullable(),
    })
    .nullable(),
  contacts: z
    .array(
      z.object({
        formattedName: z.string().nullable(),
        phones: z.array(z.string()),
      }),
    )
    .nullable(),
  reaction: z
    .object({
      emoji: z.string().nullable(),
      referencedProviderMessageId: z.string().nullable(),
    })
    .nullable(),
  interactive: z
    .object({
      kind: z.string().nullable(),
      title: z.string().nullable(),
    })
    .nullable(),
  providerOccurredAt: z.date().nullable(),
  receivedAt: z.date(),
  providerStatus: WhatsAppMessageProviderStatusSchema.nullable(),
  sendState: WhatsAppMessageSendStateSchema.nullable(),
  edited: z.boolean(),
  revoked: z.boolean(),
  groupSenderDisplayName: z.string().nullable(),
  groupQuotedPreview: z.string().nullable(),
});

export const WhatsAppSendTextBodySchema = z
  .object({
    text: z.string().min(1).max(WHATSAPP_TEXT_BODY_MAX),
    replyToMessageId: z.string().uuid().optional(),
  })
  .strict();

export const WhatsAppGroupContextSchema = z.object({
  groupName: z.string().nullable(),
  participantCount: z.number().int().nonnegative(),
  participants: z.array(
    z.object({
      providerId: z.string(),
      displayName: z.string().nullable(),
    }),
  ),
});

export const WhatsAppSendMessageResponseSchema = z.object({
  message: WhatsAppMessageSchema,
  conversation: WhatsAppConversationDetailSchema,
});

export const WhatsAppIdempotencyHeadersSchema = z
  .object({
    "idempotency-key": z.string().trim().min(8).max(128),
  })
  .passthrough();

export const ListWhatsAppConversationsQuerySchema = PaginationQuerySchema.extend({
  search: z.string().trim().min(1).max(100).optional(),
  unread: z.enum(["true", "false"]).optional(),
});

export const ListWhatsAppMessagesQuerySchema = PaginationQuerySchema;

export const WhatsAppTemplateSchema = z.object({
  providerTemplateId: z.string(),
  name: z.string(),
  language: z.string(),
  status: z.enum(["APPROVED", "PENDING", "REJECTED", "PAUSED", "DISABLED", "OTHER"]),
  category: z.string().nullable(),
  sendable: z.boolean(),
  bodyText: z.string().nullable(),
  headerText: z.string().nullable(),
  footerText: z.string().nullable(),
  bodyVariableCount: z.number().int().nonnegative(),
  headerVariableCount: z.number().int().nonnegative(),
});

export const WhatsAppSendTemplateBodySchema = z
  .object({
    name: z.string().trim().min(1).max(512),
    language: z.string().trim().min(1).max(32),
    headerParameters: z.array(z.string().min(1).max(1024)).max(10).optional(),
    bodyParameters: z.array(z.string().min(1).max(1024)).max(20).optional(),
  })
  .strict();

export const WhatsAppCustomerMatchSchema = z.object({
  state: z.enum(["NO_MATCH", "NO_SAFE_MATCH", "ONE_MATCH", "AMBIGUOUS"]),
  customer: WhatsAppLinkedCustomerSchema,
});

const WhatsAppCustomerContextContractSchema = z.object({
  id: z.string().uuid(),
  contractNumber: z.string(),
  status: z.enum([
    "AWAITING",
    "FORM",
    "SIGNED",
    "PAID",
    "ACTIVE",
    "RETOUT",
    "REVIEW",
    "CLOSED",
  ]),
  expectedReturnAt: z.coerce.date(),
  vehicleName: z.string(),
  plateNumber: z.string(),
  companyCode: z.string(),
  companyDisplayName: z.string(),
});

export const WhatsAppCustomerContextSchema = z.object({
  linked: z.boolean(),
  customer: WhatsAppLinkedCustomerSchema,
  contracts: z
    .object({
      canRead: z.boolean(),
      active: WhatsAppCustomerContextContractSchema.nullable(),
      latest: WhatsAppCustomerContextContractSchema.nullable(),
    })
    .nullable(),
});

export const WhatsAppCustomerLinkBodySchema = z
  .object({
    customerId: z.number().int().positive(),
  })
  .strict();

export const WhatsAppHistorySyncStatusSchema = z.object({
  runId: z.string().uuid().nullable(),
  connectionId: z.string().uuid().nullable(),
  status: z.enum(["IDLE", "QUEUED", "RUNNING", "COMPLETED", "FAILED", "CANCELLED"]),
  phase: z.enum(["CHATS", "GROUPS", "MESSAGES", "DONE"]).nullable(),
  chatsDiscovered: z.number().int(),
  chatsCompleted: z.number().int(),
  chatsQueued: z.number().int(),
  chatQueueIndex: z.number().int(),
  messagesImported: z.number().int(),
  messagesSkipped: z.number().int(),
  chatsSkipped: z.number().int(),
  completedWithSkips: z.boolean(),
  mode: z.enum(["FULL", "INCREMENTAL"]),
  skippedChatsSummary: z.array(
    z.object({
      chatIdSuffix: z.string(),
      reasonCode: z.string(),
    }),
  ),
  cancelRequested: z.boolean(),
  lastErrorCode: z.string().nullable(),
  partialHistoryNotice: z.literal(true),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  updatedAt: z.string().nullable(),
  suggestedSyncMode: z.enum(["FULL", "INCREMENTAL"]),
  lastSuccessfulSyncAt: z.string().nullable(),
});

export const WhatsAppContactSyncStatusSchema = z.object({
  status: z.enum(["IDLE", "RUNNING"]),
  contactsOffset: z.number().int().nonnegative(),
  lastSyncedAt: z.date().nullable(),
});

export const WhatsAppHistorySyncStartBodySchema = z
  .object({
    execute: z.boolean().optional().default(true),
    mode: z.enum(["FULL", "INCREMENTAL"]).optional(),
  })
  .strict();

export type WhatsAppConversationListItemDto = z.infer<typeof WhatsAppConversationListItemSchema>;
export type WhatsAppConversationDetailDto = z.infer<typeof WhatsAppConversationDetailSchema>;
export type WhatsAppMessageDto = z.infer<typeof WhatsAppMessageSchema>;
export type ListWhatsAppConversationsQuery = z.infer<typeof ListWhatsAppConversationsQuerySchema>;
export type ListWhatsAppMessagesQuery = z.infer<typeof ListWhatsAppMessagesQuerySchema>;
export type WhatsAppTemplateDto = z.infer<typeof WhatsAppTemplateSchema>;
export type WhatsAppSendTemplateBody = z.infer<typeof WhatsAppSendTemplateBodySchema>;
export type WhatsAppCustomerMatchDto = z.infer<typeof WhatsAppCustomerMatchSchema>;
export type WhatsAppCustomerContextDto = z.infer<typeof WhatsAppCustomerContextSchema>;
export type WhatsAppGroupContext = z.infer<typeof WhatsAppGroupContextSchema>;
export type WhatsAppContactSyncStatusDto = z.infer<typeof WhatsAppContactSyncStatusSchema>;
export type WhatsAppHistorySyncStatusDto = z.infer<typeof WhatsAppHistorySyncStatusSchema>;
