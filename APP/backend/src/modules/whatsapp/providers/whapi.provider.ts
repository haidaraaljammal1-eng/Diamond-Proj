import { env } from "src/config/env";
import {
  WHAPI_BASE64_MAX_LENGTH,
  WHAPI_DOCUMENT_FILENAME_MAX,
  WHAPI_MEDIA_MAX_BYTES,
  whapiRuntimeConfig,
} from "src/modules/whatsapp/whapi.config";
import { whapiMediaIdFromLocator, whapiMediaLocator } from "src/modules/whatsapp/whapi.media-fields";
import { planDiamondWhapiSettings, verifyDiamondWhapiHook } from "src/modules/whatsapp/whapi.settings";
import { mapWhapiHealthStatus } from "src/modules/whatsapp/whapi.status";
import { WHAPI_CAPABILITIES } from "src/modules/whatsapp/whatsapp.capabilities";
import {
  mapWhapiHttpFailure,
  WhapiClient,
  WhapiHttpError,
} from "src/modules/whatsapp/providers/whapi.client";
import type {
  WhatsAppAccessCredential,
  WhatsAppGrantedPhone,
  WhatsAppGrantedWaba,
  WhatsAppInspectedAccess,
  WhatsAppInstanceIdentity,
  WhatsAppInstanceSettings,
  WhatsAppMediaBytes,
  WhatsAppMediaMetadata,
  WhatsAppProvider,
  WhatsAppProviderResult,
  WhatsAppProviderTemplate,
  WhatsAppQrPayload,
  WhatsAppSendMediaInput,
  WhatsAppSendOutboundMediaInput,
  WhatsAppSendTemplateInput,
  WhatsAppSendTextAccepted,
  WhatsAppSendTextInput,
  WhatsAppSessionSnapshot,
  WhatsAppUploadMediaInput,
} from "src/modules/whatsapp/whatsapp.types";

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/**
 * Whapi SentMessage is `{ sent: boolean, message: Message }`. HTTP 2xx alone is not a send:
 * `sent: false` is a provider refusal, and an accepted send without a message id cannot be
 * reconciled, so its outcome is unknown.
 */
export function parseWhapiSendResponse(
  json: unknown,
): WhatsAppProviderResult<WhatsAppSendTextAccepted> {
  const body = asRecord(json);
  if (!body) return { ok: false, code: "SEND_UNKNOWN", providerErrorCode: "whapi:unparsable_response" };
  if (body.sent === false) return { ok: false, code: "SEND_REJECTED", providerErrorCode: "whapi:sent_false" };
  const message = asRecord(body.message);
  const id = asString(message?.id) ?? asString(body.id);
  if (!id) return { ok: false, code: "SEND_UNKNOWN", providerErrorCode: "whapi:message_id_missing" };
  return { ok: true, value: { providerMessageId: id } };
}

/**
 * Settings view of one hook. With a Diamond callback URL only that exact hook counts;
 * subscriptions on unrelated hooks are never added together.
 */
function parseWhapiSettings(json: unknown, diamond?: { webhookUrl: string; secret: string }): WhatsAppInstanceSettings {
  const body = asRecord(json) ?? {};
  if (diamond) {
    const check = verifyDiamondWhapiHook(body, diamond);
    const has = (key: string) => check.hookFound && !check.missingEvents.includes(key);
    return {
      sendDelay: 0,
      sendDelayMax: 0,
      webhookUrl: check.hookFound ? diamond.webhookUrl : null,
      webhookMessageReceived: has("messages.post"),
      webhookMessageCreate: has("messages.post"),
      webhookMessageAck: has("statuses.post"),
      webhookMessageDownloadMedia: !check.downloadsDisabled,
      webhookMessageRevisions: has("messages.patch") && has("messages.delete"),
      webhookVerified: check.ok,
    };
  }
  const autoDownload = asRecord(body.media)?.auto_download;
  const downloadDisabled =
    autoDownload === undefined ||
    autoDownload === false ||
    (Array.isArray(autoDownload) && autoDownload.length === 0);
  return {
    sendDelay: 0,
    sendDelayMax: 0,
    webhookUrl: null,
    webhookMessageReceived: false,
    webhookMessageCreate: false,
    webhookMessageAck: false,
    webhookMessageDownloadMedia: !downloadDisabled,
    webhookMessageRevisions: false,
    webhookVerified: false,
  };
}

function mediaPath(kind: WhatsAppSendOutboundMediaInput["kind"]): string {
  switch (kind) {
    case "IMAGE":
      return "/messages/image";
    case "DOCUMENT":
      return "/messages/document";
    case "AUDIO":
      return "/messages/audio";
    case "VIDEO":
      return "/messages/video";
    default:
      return "/messages/document";
  }
}

function mediaMaxBytes(kind: WhatsAppSendOutboundMediaInput["kind"]): number {
  switch (kind) {
    case "IMAGE":
      return WHAPI_MEDIA_MAX_BYTES.IMAGE;
    case "AUDIO":
      return WHAPI_MEDIA_MAX_BYTES.AUDIO;
    case "VIDEO":
      return WHAPI_MEDIA_MAX_BYTES.VIDEO;
    default:
      return WHAPI_MEDIA_MAX_BYTES.DOCUMENT;
  }
}

export class WhapiWhatsAppProvider implements WhatsAppProvider {
  readonly name = "whapi";
  readonly configured = true;

  constructor(
    private readonly apiUrl: string,
    private readonly fetchImpl?: typeof fetch,
  ) {}

  capabilities() {
    return WHAPI_CAPABILITIES;
  }

  private client(token: string): WhapiClient {
    return new WhapiClient({ apiUrl: this.apiUrl, token, fetchImpl: this.fetchImpl });
  }

  async getSession(accessToken: string): Promise<WhatsAppProviderResult<WhatsAppSessionSnapshot>> {
    try {
      const { status, json } = await this.client(accessToken).getJson("/health");
      if (status < 200 || status >= 300) return { ok: false, code: mapWhapiHttpFailure(status, json) };
      const mapped = mapWhapiHealthStatus(json);
      const raw = asString(asRecord(asRecord(json)?.status)?.text) ?? "unknown";
      return { ok: true, value: { status: mapped, rawStatus: raw } };
    } catch (error) {
      return { ok: false, code: error instanceof WhapiHttpError ? error.code : "SEND_UNKNOWN" };
    }
  }

  async getInstanceIdentity(
    accessToken: string,
  ): Promise<WhatsAppProviderResult<WhatsAppInstanceIdentity>> {
    try {
      const health = await this.client(accessToken).getJson("/health");
      if (health.status < 200 || health.status >= 300) {
        return { ok: false, code: mapWhapiHttpFailure(health.status, health.json) };
      }
      const body = asRecord(health.json) ?? {};
      const user = asRecord(body.user) ?? asRecord(body.me);
      const channelId = asString(body.channel_id);
      const chatId = user ? (asString(user.id) ?? asString(user.chat_id)) : null;
      const displayName = user ? (asString(user.name) ?? asString(user.pushname)) : null;
      const explicitPhone = user ? asString(user.phone) : asString(body.phone);
      const displayPhone =
        explicitPhone ??
        (chatId?.includes("@") ? (chatId.split("@")[0] ?? null) : null) ??
        (chatId && /^[0-9]+$/.test(chatId) ? chatId : null);
      return { ok: true, value: { chatId, displayPhone, displayName, channelId } };
    } catch (error) {
      return { ok: false, code: error instanceof WhapiHttpError ? error.code : "SEND_UNKNOWN" };
    }
  }

  async getInstanceSettings(
    accessToken: string,
  ): Promise<WhatsAppProviderResult<WhatsAppInstanceSettings>> {
    try {
      const { status, json } = await this.client(accessToken).getJson("/settings");
      if (status < 200 || status >= 300) return { ok: false, code: mapWhapiHttpFailure(status, json) };
      return { ok: true, value: parseWhapiSettings(json) };
    } catch (error) {
      return { ok: false, code: error instanceof WhapiHttpError ? error.code : "SEND_UNKNOWN" };
    }
  }

  async getQr(accessToken: string): Promise<WhatsAppProviderResult<WhatsAppQrPayload>> {
    try {
      const client = this.client(accessToken);
      const jsonResult = await client.getJson("/users/login");
      if (jsonResult.status >= 200 && jsonResult.status < 300) {
        const body = asRecord(jsonResult.json) ?? {};
        const qrCode = asString(body.qr) ?? asString(body.code);
        const image = asString(body.base64) ?? asString(body.image);
        if (qrCode || image) {
          return {
            ok: true,
            value: {
              qrCode,
              imageDataUrl:
                image && image.startsWith("data:")
                  ? image
                  : image
                    ? `data:image/png;base64,${image}`
                    : null,
            },
          };
        }
      }
      const image = await client.getBinary("/users/login/qr");
      if (image.status < 200 || image.status >= 300 || image.body.length === 0) {
        return { ok: false, code: "INVALID_RESPONSE" };
      }
      const mime = image.contentType?.startsWith("image/") ? image.contentType.split(";")[0] : "image/png";
      return {
        ok: true,
        value: {
          qrCode: null,
          imageDataUrl: `data:${mime};base64,${image.body.toString("base64")}`,
        },
      };
    } catch (error) {
      return { ok: false, code: error instanceof WhapiHttpError ? error.code : "SEND_UNKNOWN" };
    }
  }

  async applyWebhookSettings(
    accessToken: string,
    settings: WhatsAppInstanceSettings,
    options?: { webhookSecret?: string; force?: boolean },
  ): Promise<WhatsAppProviderResult<WhatsAppInstanceSettings>> {
    const force = options?.force === true;
    if (!force && !env.WHAPI_CONFIGURE_WEBHOOK) {
      return { ok: false, code: "NOT_CONFIGURED" };
    }
    const secret = (options?.webhookSecret ?? env.WHAPI_WEBHOOK_SECRET).trim();
    const webhookUrl = settings.webhookUrl?.trim() ?? "";
    if (!secret || !webhookUrl) return { ok: false, code: "NOT_CONFIGURED" };
    const diamond = { webhookUrl, secret };
    try {
      const client = this.client(accessToken);
      const current = await client.getJson("/settings");
      if (current.status < 200 || current.status >= 300) {
        return { ok: false, code: mapWhapiHttpFailure(current.status, current.json) };
      }
      const plan = planDiamondWhapiSettings(current.json, diamond);
      if (plan.kind === "unsafe") {
        return { ok: false, code: "VALIDATION_FAILED", providerErrorCode: `whapi:${plan.reason}` };
      }
      if (plan.kind === "patch") {
        const patched = await client.patchJson("/settings", plan.body);
        if (patched.status < 200 || patched.status >= 300) {
          return { ok: false, code: mapWhapiHttpFailure(patched.status, patched.json) };
        }
      }
      const readBack = await client.getJson("/settings");
      if (readBack.status < 200 || readBack.status >= 300) {
        return { ok: false, code: mapWhapiHttpFailure(readBack.status, readBack.json) };
      }
      return { ok: true, value: parseWhapiSettings(readBack.json, diamond) };
    } catch (error) {
      return { ok: false, code: error instanceof WhapiHttpError ? error.code : "SEND_UNKNOWN" };
    }
  }

  async assertAuthenticated(accessToken: string): Promise<WhatsAppProviderResult<true>> {
    const session = await this.getSession(accessToken);
    if (!session.ok) return session;
    if (session.value.status !== "AUTHENTICATED") return { ok: false, code: "NOT_AUTHENTICATED" };
    return { ok: true, value: true };
  }

  async sendTextMessage(
    input: WhatsAppSendTextInput,
  ): Promise<WhatsAppProviderResult<WhatsAppSendTextAccepted>> {
    const ready = await this.assertAuthenticated(input.accessToken);
    if (!ready.ok) return ready;
    const to = input.toWaId.trim();
    if (!to) return { ok: false, code: "VALIDATION_FAILED" };
    try {
      const body: Record<string, unknown> = { to, body: input.text };
      if (input.quotedProviderMessageId?.trim()) {
        body.quoted = input.quotedProviderMessageId.trim();
      }
      const { status, json } = await this.client(input.accessToken).postJson("/messages/text", body);
      if (status < 200 || status >= 300) return { ok: false, code: mapWhapiHttpFailure(status, json) };
      return parseWhapiSendResponse(json);
    } catch (error) {
      return { ok: false, code: error instanceof WhapiHttpError ? error.code : "SEND_UNKNOWN" };
    }
  }

  async sendOutboundMedia(
    input: WhatsAppSendOutboundMediaInput,
  ): Promise<WhatsAppProviderResult<WhatsAppSendTextAccepted>> {
    const ready = await this.assertAuthenticated(input.accessToken);
    if (!ready.ok) return ready;
    if (input.bytes.length > mediaMaxBytes(input.kind)) return { ok: false, code: "VALIDATION_FAILED" };
    const encoded = input.bytes.toString("base64");
    if (encoded.length > WHAPI_BASE64_MAX_LENGTH) return { ok: false, code: "VALIDATION_FAILED" };
    const dataUri = `data:${input.mimeType};base64,${encoded}`;
    const body: Record<string, unknown> = {
      to: input.toChatId,
      media: dataUri,
      mime_type: input.mimeType,
    };
    if (!input.voice && !input.sticker && input.kind === "DOCUMENT") {
      body.filename = input.filename.slice(0, WHAPI_DOCUMENT_FILENAME_MAX);
    }
    if (!input.voice && !input.sticker && input.kind !== "AUDIO" && input.caption) {
      body.caption = input.caption.slice(0, 1024);
    }
    const path = input.voice
      ? "/messages/voice"
      : input.sticker
        ? "/messages/sticker"
        : mediaPath(input.kind);
    try {
      const { status, json } = await this.client(input.accessToken).postJson(path, body);
      if (status < 200 || status >= 300) return { ok: false, code: mapWhapiHttpFailure(status, json) };
      return parseWhapiSendResponse(json);
    } catch (error) {
      return { ok: false, code: error instanceof WhapiHttpError ? error.code : "SEND_UNKNOWN" };
    }
  }

  /** Provider read receipt (WHAPI-2 may wire from conversation read). */
  async markProviderMessageRead(
    accessToken: string,
    providerMessageId: string,
  ): Promise<WhatsAppProviderResult<{ success: boolean }>> {
    const id = providerMessageId.trim();
    if (!id) return { ok: false, code: "VALIDATION_FAILED" };
    try {
      const { status, json } = await this.client(accessToken).putJson(`/messages/${encodeURIComponent(id)}`, {});
      if (status < 200 || status >= 300) return { ok: false, code: mapWhapiHttpFailure(status, json) };
      return { ok: true, value: { success: true } };
    } catch (error) {
      return { ok: false, code: error instanceof WhapiHttpError ? error.code : "SEND_UNKNOWN" };
    }
  }

  async exchangeAuthorizationCode(): Promise<WhatsAppProviderResult<WhatsAppAccessCredential>> {
    return { ok: false, code: "NOT_CONFIGURED" };
  }
  async inspectGrantedBusinessAccess(): Promise<WhatsAppProviderResult<WhatsAppInspectedAccess>> {
    return { ok: false, code: "NOT_CONFIGURED" };
  }
  async listGrantedWhatsAppBusinessAccounts(): Promise<WhatsAppProviderResult<WhatsAppGrantedWaba[]>> {
    return { ok: false, code: "NOT_CONFIGURED" };
  }
  async listGrantedPhoneNumbers(): Promise<WhatsAppProviderResult<WhatsAppGrantedPhone[]>> {
    return { ok: false, code: "NOT_CONFIGURED" };
  }
  async validatePhoneNumberAccess(): Promise<WhatsAppProviderResult<WhatsAppGrantedPhone>> {
    return { ok: false, code: "NOT_CONFIGURED" };
  }
  async validateCredential(accessToken: string): Promise<WhatsAppProviderResult<{ isValid: boolean }>> {
    const session = await this.getSession(accessToken);
    if (!session.ok) return { ok: false, code: session.code };
    return { ok: true, value: { isValid: session.value.status === "AUTHENTICATED" } };
  }
  async subscribeWaba(): Promise<WhatsAppProviderResult<{ success: boolean }>> {
    return { ok: false, code: "NOT_CONFIGURED" };
  }
  async getWebhookSubscriptionStatus(): Promise<WhatsAppProviderResult<{ subscribed: boolean }>> {
    return { ok: false, code: "NOT_CONFIGURED" };
  }
  async listMessageTemplates(): Promise<WhatsAppProviderResult<WhatsAppProviderTemplate[]>> {
    return { ok: true, value: [] };
  }
  async sendTemplateMessage(): Promise<WhatsAppProviderResult<WhatsAppSendTextAccepted>> {
    return { ok: false, code: "NOT_CONFIGURED" };
  }
  async getMediaMetadata(
    _accessToken: string,
    mediaId: string,
  ): Promise<WhatsAppProviderResult<WhatsAppMediaMetadata>> {
    const id = whapiMediaIdFromLocator(mediaId);
    if (!id) return { ok: false, code: "VALIDATION_FAILED" };
    return {
      ok: true,
      value: { mediaId: id, mimeType: null, fileSize: null, sha256: null, url: whapiMediaLocator(id) },
    };
  }
  async downloadMedia(
    accessToken: string,
    url: string,
  ): Promise<WhatsAppProviderResult<WhatsAppMediaBytes>> {
    const id = whapiMediaIdFromLocator(url);
    if (!id) return { ok: false, code: "VALIDATION_FAILED" };
    try {
      const binary = await this.client(accessToken).getBinary(
        `/media/${encodeURIComponent(id)}`,
        30_000,
        WHAPI_MEDIA_MAX_BYTES.VIDEO,
      );
      if (binary.status === 404) return { ok: false, code: "VALIDATION_FAILED" };
      if (binary.status < 200 || binary.status >= 300) {
        return { ok: false, code: mapWhapiHttpFailure(binary.status, null) };
      }
      if (binary.body.length === 0 || binary.body.length > WHAPI_MEDIA_MAX_BYTES.VIDEO) {
        return { ok: false, code: "VALIDATION_FAILED" };
      }
      return { ok: true, value: { body: binary.body, contentType: binary.contentType } };
    } catch (error) {
      return { ok: false, code: error instanceof WhapiHttpError ? error.code : "SEND_UNKNOWN" };
    }
  }
  async uploadMedia(): Promise<WhatsAppProviderResult<{ mediaId: string }>> {
    return { ok: false, code: "NOT_CONFIGURED" };
  }
  async sendMediaMessage(
    _input: WhatsAppSendMediaInput,
  ): Promise<WhatsAppProviderResult<WhatsAppSendTextAccepted>> {
    return { ok: false, code: "NOT_CONFIGURED" };
  }
}

export function createWhapiWhatsAppProvider(fetchImpl?: typeof fetch): WhapiWhatsAppProvider {
  const cfg = whapiRuntimeConfig();
  return new WhapiWhatsAppProvider(cfg.apiUrl, fetchImpl);
}
