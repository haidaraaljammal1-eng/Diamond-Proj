export type WhatsAppContactSyncStatusDto = {
  status: "IDLE" | "RUNNING";
  contactsOffset: number;
  lastSyncedAt: string | null;
};

export interface WhatsAppContactProfileListItemDto {
  id: string;
  providerContactId: string;
  displayName: string | null;
  hasProfilePicture: boolean;
  conversationId: string | null;
}

export type WhatsAppHistorySyncStatusDto = {
  runId: string | null;
  connectionId: string | null;
  suggestedSyncMode: "FULL" | "INCREMENTAL";
  lastSuccessfulSyncAt: string | null;
  status: "IDLE" | "QUEUED" | "RUNNING" | "COMPLETED" | "FAILED" | "CANCELLED";
  phase: "CHATS" | "GROUPS" | "MESSAGES" | "DONE" | null;
  chatsDiscovered: number;
  chatsCompleted: number;
  chatsQueued: number;
  chatQueueIndex: number;
  messagesImported: number;
  messagesSkipped: number;
  chatsSkipped: number;
  completedWithSkips: boolean;
  mode: "FULL" | "INCREMENTAL";
  skippedChatsSummary: { chatIdSuffix: string; reasonCode: string }[];
  cancelRequested: boolean;
  lastErrorCode: string | null;
  partialHistoryNotice: true;
  startedAt: string | null;
  completedAt: string | null;
  updatedAt: string | null;
};

export const WHATSAPP_PAGE_SIZE = 20;
export const WHATSAPP_MESSAGE_PAGE_SIZE = 20;
/** Official Cloud API text body maximum. Backend remains authoritative. */
export const WHATSAPP_TEXT_BODY_MAX = 4096;

export type WhatsAppMessageSendState = "PENDING" | "ACCEPTED" | "FAILED" | "UNKNOWN";

export type WhatsAppMessagingEligibilityReason =
  | "READY"
  | "NO_ACTIVE_CONNECTION"
  | "CONNECTION_INACTIVE"
  | "WEBHOOK_NOT_ACTIVE"
  | "CUSTOMER_SERVICE_WINDOW_CLOSED"
  | "CUSTOMER_SERVICE_WINDOW_UNKNOWN"
  | "PROVIDER_NOT_CONFIGURED"
  | "PROVIDER_NOT_AUTHENTICATED"
  | "QR_REQUIRED"
  | "CONNECTION_SUSPENDED";

export type WhatsAppCapabilityProvider = "META_CLOUD" | "ULTRAMSG" | "WHAPI";

export interface WhatsAppProviderCapabilities {
  provider: WhatsAppCapabilityProvider;
  supportsQrAuthentication: boolean;
  supportsDirectOutboundMedia: boolean;
  recipientAddressing: "WA_ID" | "PROVIDER_CHAT_ID";
  supportsEmbeddedSignup: boolean;
  supportsFreeText: boolean;
  supportsTemplates: boolean;
  requiresCustomerServiceWindow: boolean;
  supportsImage: boolean;
  supportsDocument: boolean;
  supportsAudio: boolean;
  supportsVideo: boolean;
  supportsProviderReadReceipt: boolean;
  supportsWebhookReceived: boolean;
  supportsWebhookCreate: boolean;
  supportsWebhookAck: boolean;
}

export const META_CLOUD_CAPABILITIES: WhatsAppProviderCapabilities = {
  provider: "META_CLOUD",
  supportsQrAuthentication: false,
  supportsDirectOutboundMedia: false,
  recipientAddressing: "WA_ID",
  supportsEmbeddedSignup: true,
  supportsFreeText: true,
  supportsTemplates: true,
  requiresCustomerServiceWindow: true,
  supportsImage: true,
  supportsDocument: true,
  supportsAudio: true,
  supportsVideo: true,
  supportsProviderReadReceipt: false,
  supportsWebhookReceived: true,
  supportsWebhookCreate: false,
  supportsWebhookAck: true,
};

export const WHAPI_CAPABILITIES: WhatsAppProviderCapabilities = {
  provider: "WHAPI",
  supportsQrAuthentication: true,
  supportsDirectOutboundMedia: true,
  recipientAddressing: "PROVIDER_CHAT_ID",
  supportsEmbeddedSignup: false,
  supportsFreeText: true,
  supportsTemplates: false,
  requiresCustomerServiceWindow: false,
  supportsImage: true,
  supportsDocument: true,
  supportsAudio: true,
  supportsVideo: true,
  supportsProviderReadReceipt: true,
  supportsWebhookReceived: true,
  supportsWebhookCreate: true,
  supportsWebhookAck: true,
};

export const ULTRAMSG_CAPABILITIES: WhatsAppProviderCapabilities = {
  provider: "ULTRAMSG",
  supportsQrAuthentication: true,
  supportsDirectOutboundMedia: true,
  recipientAddressing: "PROVIDER_CHAT_ID",
  supportsEmbeddedSignup: false,
  supportsFreeText: true,
  supportsTemplates: false,
  requiresCustomerServiceWindow: false,
  supportsImage: true,
  supportsDocument: true,
  supportsAudio: true,
  supportsVideo: true,
  supportsProviderReadReceipt: false,
  supportsWebhookReceived: true,
  supportsWebhookCreate: true,
  supportsWebhookAck: true,
};

export type WhatsAppProviderSessionStatus =
  | "INITIALIZING"
  | "QR_REQUIRED"
  | "RETRYING"
  | "LOADING"
  | "AUTHENTICATED"
  | "DISCONNECTED"
  | "STANDBY"
  | "UNKNOWN";

export interface WhatsAppMessagingEligibility {
  canSendText: boolean;
  canSendMedia: boolean;
  canSendTemplate: boolean;
  reason: WhatsAppMessagingEligibilityReason;
  windowExpiresAt: string | null;
}

export type WhatsAppConnectionStatus =
  | "DISCONNECTED"
  | "LINKING"
  | "LINKED"
  | "REAUTH_REQUIRED"
  | "ERROR";

export type WhatsAppWebhookStatus =
  | "NOT_CONFIGURED"
  | "PENDING"
  | "ACTIVE"
  | "ERROR";

export type WhatsAppMessageType =
  | "TEXT"
  | "IMAGE"
  | "DOCUMENT"
  | "AUDIO"
  | "VIDEO"
  | "LOCATION"
  | "CONTACTS"
  | "INTERACTIVE"
  | "REACTION"
  | "STICKER"
  | "TEMPLATE"
  | "UNKNOWN";

export type WhatsAppMessageDirection = "INBOUND" | "OUTBOUND";

export type WhatsAppMessageProviderStatus =
  | "PENDING"
  | "SENT"
  | "DELIVERED"
  | "READ"
  | "FAILED";

export type WhatsAppConversationFilter = "all" | "unread";

export interface WhatsAppPageMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface WhatsAppConnectionDto {
  status: WhatsAppConnectionStatus;
  provider: "META_CLOUD_API" | "ULTRAMSG" | "WHAPI";
  displayPhoneNumber: string | null;
  verifiedName: string | null;
  businessAccountName: string | null;
  connectedAt: string | null;
  connectedBy: { id: number; name: string | null } | null;
  lastValidatedAt: string | null;
  webhookStatus: WhatsAppWebhookStatus;
  lastWebhookAt: string | null;
  providerSessionStatus: WhatsAppProviderSessionStatus | null;
  capabilities: WhatsAppProviderCapabilities;
  webhookVerifiedAt?: string | null;
  webhookDelivery?: WhatsAppWebhookDelivery;
  /** Outbound sending is paused until a manager resumes the channel. */
  suspended?: boolean;
  suspendedAt?: string | null;
  suspendedReason?: string | null;
  /** Effective per-kind upload limit (bytes); the backend enforces the same values. */
  mediaUploadMaxBytes?: Record<WhatsAppUploadKind, number>;
}

export type WhatsAppWebhookDelivery =
  | "NOT_CONFIGURED"
  | "CONFIGURED_UNVERIFIED"
  | "VERIFIED_AWAITING_FIRST_EVENT"
  | "RECEIVING"
  | "ERROR";

export type WhatsAppUploadKind = "IMAGE" | "DOCUMENT" | "AUDIO" | "VIDEO";

/**
 * Outcome of one send call. ACCEPTED / UNKNOWN / FAILED come from the backend send state.
 * REJECTED: the request was refused (4xx) and repeating it cannot succeed. ERROR: transport
 * or server failure, so the same idempotency key must be reused for a safe retry.
 * BUSY: this conversation already has a send in flight.
 */
export type WhatsAppSendOutcome = "ACCEPTED" | "UNKNOWN" | "FAILED" | "REJECTED" | "ERROR" | "BUSY";

export interface WhatsAppConversationConnectionDto {
  displayPhoneNumber: string | null;
  verifiedName: string | null;
}

export type WhatsAppConversationKind = "DIRECT" | "GROUP";

export interface WhatsAppConversationListItemDto {
  id: string;
  kind: WhatsAppConversationKind;
  customerWaId: string;
  customerDisplayName: string | null;
  displayTitle: string;
  hasAvatar: boolean;
  lastMessagePreview: string | null;
  lastMessageType: WhatsAppMessageType | null;
  lastMessageAt: string | null;
  unreadCount: number;
  lastInboundAt: string | null;
  customerLinked: boolean;
  connection: WhatsAppConversationConnectionDto;
}

export interface WhatsAppLinkedCustomerDto {
  id: number;
  name: string;
  mobile: string | null;
  externalId: string | null;
}

export interface WhatsAppConversationDetailDto extends WhatsAppConversationListItemDto {
  lastReadAt: string | null;
  createdAt: string;
  customerLink: {
    linked: boolean;
    customer: WhatsAppLinkedCustomerDto | null;
    linkedAt: string | null;
  };
  messagingEligibility: WhatsAppMessagingEligibility;
}

export interface WhatsAppMessageDto {
  id: string;
  direction: WhatsAppMessageDirection;
  messageType: WhatsAppMessageType;
  textBody: string | null;
  caption: string | null;
  mediaFilename: string | null;
  mediaMimeType: string | null;
  mediaSizeBytes: number | null;
  hasProtectedMedia: boolean;
  mediaExpired?: boolean;
  voiceNote?: boolean;
  templateName: string | null;
  templateLanguage: string | null;
  templatePreview: string | null;
  location: {
    latitude: number | null;
    longitude: number | null;
    name: string | null;
    address: string | null;
  } | null;
  contacts: { formattedName: string | null; phones: string[] }[] | null;
  reaction: { emoji: string | null; referencedProviderMessageId: string | null } | null;
  interactive: { kind: string | null; title: string | null } | null;
  providerOccurredAt: string | null;
  receivedAt: string;
  providerStatus: WhatsAppMessageProviderStatus | null;
  sendState: WhatsAppMessageSendState | null;
  edited?: boolean;
  revoked?: boolean;
  groupSenderDisplayName?: string | null;
  groupQuotedPreview?: string | null;
}

export interface WhatsAppGroupContextDto {
  groupName: string | null;
  participantCount: number;
  participants: { providerId: string; displayName: string | null }[];
}

export interface WhatsAppTemplateDto {
  providerTemplateId: string;
  name: string;
  language: string;
  status: "APPROVED" | "PENDING" | "REJECTED" | "PAUSED" | "DISABLED" | "OTHER";
  category: string | null;
  sendable: boolean;
  bodyText: string | null;
  headerText: string | null;
  footerText: string | null;
  bodyVariableCount: number;
  headerVariableCount: number;
}

export interface WhatsAppCustomerMatchDto {
  state: "NO_MATCH" | "NO_SAFE_MATCH" | "ONE_MATCH" | "AMBIGUOUS";
  customer: WhatsAppLinkedCustomerDto | null;
}

export interface WhatsAppCustomerContextContractDto {
  id: string;
  contractNumber: string;
  status: string;
  expectedReturnAt: string;
  vehicleName: string;
  plateNumber: string;
  companyCode: string;
  companyDisplayName: string;
}

export interface WhatsAppCustomerContextDto {
  linked: boolean;
  customer: WhatsAppLinkedCustomerDto | null;
  contracts: {
    canRead: boolean;
    active: WhatsAppCustomerContextContractDto | null;
    latest: WhatsAppCustomerContextContractDto | null;
  } | null;
}

export interface WhatsAppQrDto {
  imageDataUrl: string | null;
  qrCode: string | null;
}

export interface WhatsAppConnectionAttemptStartDto {
  attemptId: string;
  state: string;
  expiresAt: string;
  provider: "META_CLOUD_API";
  bootstrap: {
    appId: string | null;
    graphApiVersion: string;
    configId: string | null;
  };
}

export interface WhatsAppGrantedChoiceDto {
  wabaId: string;
  businessName: string | null;
  phoneNumberId: string;
  displayPhoneNumber: string;
  verifiedName: string | null;
}

export interface WhatsAppSendResult {
  message: WhatsAppMessageDto;
  conversation: WhatsAppConversationDetailDto;
}

export interface WhatsAppListQuery {
  search: string;
  unread: boolean;
  page: number;
  pageSize: number;
}

export interface WhatsAppMessageQuery {
  page: number;
  pageSize: number;
}

export type WhatsAppLoadStatus = "idle" | "loading" | "ready" | "error";

export type WhatsAppConnectionBanner =
  | "none"
  | "disconnected"
  | "webhookInactive"
  | "reauth"
  | "error"
  | "qrRequired"
  | "connecting"
  | "retrying"
  | "sessionDisconnected"
  | "standby"
  | "suspended";
