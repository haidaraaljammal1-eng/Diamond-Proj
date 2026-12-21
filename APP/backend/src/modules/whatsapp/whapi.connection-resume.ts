import type { PrismaClient, WhatsAppConnectionStatus } from "@prisma/client";
import { acquireAdvisoryLock } from "src/lib/db/advisory-lock";
import { withTransaction } from "src/lib/db/transaction";
import type { AuditContext } from "src/types/fastify";
import { env } from "src/config/env";
import {
  WHATSAPP_AUDIT,
  WHATSAPP_CONNECTION_LOCK_NS,
  WHATSAPP_CURRENT_STATUSES,
  WHATSAPP_OFFICE_LOCK_ID,
} from "src/modules/whatsapp/whatsapp.constants";
import { decryptWhatsAppCredential } from "src/modules/whatsapp/whatsapp.credentials";
import { whatsappError } from "src/modules/whatsapp/whatsapp.errors";
import { toConnectionDto } from "src/modules/whatsapp/whatsapp.mapper";
import { writeWhatsAppRealtimeEvent } from "src/modules/whatsapp/whatsapp.realtime-outbox";
import { publishWhatsAppRealtime } from "src/modules/whatsapp/whatsapp.realtime-publisher";
import type { WhatsAppProvider } from "src/modules/whatsapp/whatsapp.types";
import {
  diamondWhapiWebhookUrl,
  publicWebhookUrlRequired,
  whapiReportedChannelMatches,
} from "src/modules/whatsapp/whapi.config";
import { decodeWhapiWebhookMaterial } from "src/modules/whatsapp/whapi.webhook-material";
import {
  whapiDiamondHookVerified,
  withWhapiConnectionLease,
} from "src/modules/whatsapp/whapi.office-connection";

type AuditWrite = (partial: Partial<AuditContext>) => void;

const CURRENT_STATUSES: WhatsAppConnectionStatus[] = [...WHATSAPP_CURRENT_STATUSES];

const CONNECTION_PUBLIC = {
  id: true,
  status: true,
  provider: true,
  displayPhoneNumber: true,
  verifiedName: true,
  businessAccountName: true,
  connectedAt: true,
  lastValidatedAt: true,
  webhookStatus: true,
  lastWebhookAt: true,
  providerSessionStatus: true,
  webhookVerifiedAt: true,
  suspendedAt: true,
  suspendedReason: true,
  connectedBy: { select: { id: true, name: true } },
} as const;

/**
 * Explicit, authorized lift of a local suspension. The stored credential must still be
 * authenticated, report the stored channel, and the exact Diamond hook (stored callback key
 * and secret) must read back from the provider. Any failure leaves the suspension in place.
 */
export async function resumeWhapiOfficeConnection(
  prisma: PrismaClient,
  input: { userId: number; audit: AuditWrite; provider: WhatsAppProvider },
) {
  return withWhapiConnectionLease(prisma, async () => {
    if (env.WHATSAPP_PROVIDER !== "WHAPI" || !input.provider.configured) {
      throw whatsappError.providerNotConfigured();
    }
    const current = await prisma.whatsAppConnection.findFirst({
      where: { status: { in: CURRENT_STATUSES }, provider: "WHAPI" },
      select: {
        id: true,
        status: true,
        suspendedAt: true,
        suspendedReason: true,
        credentialCiphertext: true,
        providerInstanceId: true,
        webhookCallbackCiphertext: true,
      },
    });
    if (!current || current.status !== "LINKED" || !current.credentialCiphertext) {
      throw whatsappError.connectionNotFound();
    }
    if (!current.suspendedAt) throw whatsappError.connectionNotSuspended();

    const reject = (check: string): never => {
      input.audit({
        action: WHATSAPP_AUDIT.CONNECTION_RESUME_REJECTED,
        entityType: "WhatsAppConnection",
        entityId: current.id,
        metadata: { connectionId: current.id, check, suspendedReason: current.suspendedReason },
      });
      throw whatsappError.resumeVerificationFailed();
    };

    let token: string;
    let material: { callbackKey: string; webhookSecret: string | null };
    try {
      token = decryptWhatsAppCredential(current.credentialCiphertext);
      material = decodeWhapiWebhookMaterial(
        decryptWhatsAppCredential(current.webhookCallbackCiphertext ?? ""),
      );
    } catch {
      return reject("STORED_MATERIAL_UNREADABLE");
    }
    if (!material.callbackKey || !material.webhookSecret) return reject("STORED_MATERIAL_INCOMPLETE");
    if (publicWebhookUrlRequired()) throw whatsappError.publicWebhookUrlRequired();
    const webhookUrl = diamondWhapiWebhookUrl(material.callbackKey);
    if (!webhookUrl) throw whatsappError.publicWebhookUrlRequired();

    const session = await input.provider.getSession(token);
    if (!session.ok || session.value.status !== "AUTHENTICATED") return reject("SESSION_NOT_AUTHENTICATED");
    const identity = await input.provider.getInstanceIdentity(token);
    if (
      !identity.ok ||
      !current.providerInstanceId ||
      !whapiReportedChannelMatches(current.providerInstanceId, identity.value)
    ) {
      return reject("CHANNEL_NOT_VERIFIED");
    }
    const applied = await input.provider.applyWebhookSettings(
      token,
      {
        sendDelay: 0,
        sendDelayMax: 0,
        webhookUrl,
        webhookMessageReceived: true,
        webhookMessageCreate: true,
        webhookMessageAck: true,
        webhookMessageDownloadMedia: false,
      },
      { webhookSecret: material.webhookSecret, force: true },
    );
    if (!applied.ok || !whapiDiamondHookVerified(applied.value, webhookUrl)) {
      return reject("WEBHOOK_NOT_VERIFIED");
    }

    const now = new Date();
    const resumed = await withTransaction(prisma, async (tx) => {
      await acquireAdvisoryLock(tx, WHATSAPP_CONNECTION_LOCK_NS, WHATSAPP_OFFICE_LOCK_ID);
      const fresh = await tx.whatsAppConnection.findUnique({
        where: { id: current.id },
        select: { status: true, credentialCiphertext: true, suspendedAt: true },
      });
      if (
        !fresh ||
        fresh.status !== "LINKED" ||
        fresh.credentialCiphertext !== current.credentialCiphertext ||
        !fresh.suspendedAt
      ) {
        return null;
      }
      const row = await tx.whatsAppConnection.update({
        where: { id: current.id },
        data: {
          suspendedAt: null,
          suspendedReason: null,
          suspendedByUserId: null,
          providerSessionStatus: "AUTHENTICATED",
          providerSessionCheckedAt: now,
          webhookStatus: "ACTIVE",
          webhookVerifiedAt: now,
          lastValidatedAt: now,
          lastProviderErrorCode: null,
        },
        select: CONNECTION_PUBLIC,
      });
      const event = await writeWhatsAppRealtimeEvent(tx, {
        type: "whatsapp.connection.updated",
        dedupeKey: `whatsapp.connection.updated:${row.id}:RESUMED:${now.toISOString()}`,
        connectionId: row.id,
      });
      return { row, events: event ? [event] : [] };
    });
    if (!resumed) return reject("CONNECTION_CHANGED_DURING_RESUME");
    publishWhatsAppRealtime(resumed.events);
    input.audit({
      action: WHATSAPP_AUDIT.CONNECTION_RESUMED,
      entityType: "WhatsAppConnection",
      entityId: resumed.row.id,
      metadata: {
        connectionId: resumed.row.id,
        previousSuspendedReason: current.suspendedReason,
        actorUserId: input.userId,
      },
    });
    return toConnectionDto(resumed.row, input.provider.capabilities());
  });
}
