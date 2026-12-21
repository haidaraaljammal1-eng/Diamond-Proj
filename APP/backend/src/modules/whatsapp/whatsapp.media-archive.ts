import { Prisma, type PrismaClient } from "@prisma/client";
import type { FastifyBaseLogger } from "fastify";
import { acquireAdvisoryLock } from "src/lib/db/advisory-lock";
import { WHAPI_MEDIA_MAX_BYTES } from "src/modules/whatsapp/whapi.config";
import { WHATSAPP_PROTECTED_MEDIA_TYPES } from "src/modules/whatsapp/whatsapp.constants";
import { decryptWhatsAppCredential } from "src/modules/whatsapp/whatsapp.credentials";
import { sniffWhatsAppMedia } from "src/modules/whatsapp/whatsapp.media";
import {
  buildMediaStoreRecord,
  mediaStoreExpired,
  mergeMediaStore,
  readMediaStore,
  readVoiceNoteFlag,
  removeStoredMedia,
  storedMediaExists,
  WHATSAPP_MEDIA_RETENTION_MS,
  whatsappMediaExpiresAt,
  whatsappMediaRoot,
  writeStoredMedia,
} from "src/modules/whatsapp/whatsapp.media-store";
import { createWhatsAppProvider } from "src/modules/whatsapp/whatsapp.provider";

const ARCHIVE_LOCK_NS = "whatsapp_media_archive";
/** The webhook archives immediately; the sweep only retries what that missed. */
const RECOVERY_GRACE_MS = 2 * 60_000;
const RECOVERY_BATCH = 20;
const RECOVERY_MAX_ATTEMPTS = 5;
const RECOVERY_BACKOFF_MS = 10 * 60_000;

const inflight = new Map<string, Promise<boolean>>();

function acceptedMime(sniffed: string | null): sniffed is string {
  if (!sniffed) return false;
  return (
    sniffed === "image/jpeg" ||
    sniffed === "image/png" ||
    sniffed === "image/webp" ||
    sniffed === "application/pdf" ||
    sniffed.startsWith("audio/") ||
    sniffed.startsWith("video/")
  );
}

/**
 * Writes validated bytes once. An expired record is never filled again, and the
 * retention deadline is the message's createdAt + 168h however late the archive runs.
 * Returns true when a shared file exists afterwards.
 */
export async function archiveWhatsAppMediaBytes(
  prisma: PrismaClient,
  messageId: string,
  bytes: Buffer,
  voice: boolean,
  now: Date = new Date(),
  root: string = whatsappMediaRoot(),
): Promise<boolean> {
  const pending = inflight.get(messageId);
  if (pending) return pending;
  const run = archiveBody(prisma, messageId, bytes, voice, now, root).finally(() => {
    inflight.delete(messageId);
  });
  inflight.set(messageId, run);
  return run;
}

async function archiveBody(
  prisma: PrismaClient,
  messageId: string,
  bytes: Buffer,
  voice: boolean,
  now: Date,
  root: string,
): Promise<boolean> {
  const existing = await prisma.whatsAppMessage.findUnique({
    where: { id: messageId },
    select: { displayPayload: true, createdAt: true },
  });
  if (!existing) return false;
  const expiresAt = whatsappMediaExpiresAt(existing.createdAt);
  if (expiresAt.getTime() <= now.getTime()) return false;
  const current = readMediaStore(existing.displayPayload);
  if (current && mediaStoreExpired(current, now)) return false;
  if (current?.key && (await storedMediaExists(root, current.key))) return true;
  if (bytes.length === 0 || bytes.length > WHAPI_MEDIA_MAX_BYTES.VIDEO) return false;
  const sniffed = sniffWhatsAppMedia(bytes);
  if (!acceptedMime(sniffed)) return false;

  const written = await writeStoredMedia(root, bytes);
  let outcome: "stored" | "kept" | "refused";
  try {
    outcome = await prisma.$transaction(async (tx) => {
      await acquireAdvisoryLock(tx, ARCHIVE_LOCK_NS, messageId);
      const row = await tx.whatsAppMessage.findUnique({
        where: { id: messageId },
        select: { displayPayload: true },
      });
      if (!row) return "refused";
      const latest = readMediaStore(row.displayPayload);
      if (latest && mediaStoreExpired(latest, now)) return "refused";
      if (latest?.key && (await storedMediaExists(root, latest.key))) return "kept";
      const store = buildMediaStoreRecord({
        key: written.key,
        sha256: written.sha256,
        bytes: bytes.length,
        ingestedAt: now,
        expiresAt,
        voice: voice || readVoiceNoteFlag(row.displayPayload),
      });
      await tx.whatsAppMessage.update({
        where: { id: messageId },
        data: {
          displayPayload: mergeMediaStore(row.displayPayload, store) as Prisma.InputJsonValue,
          mediaMimeType: sniffed,
          mediaSizeBytes: bytes.length,
        },
      });
      return "stored";
    });
  } catch (error) {
    await removeStoredMedia(root, written.key).catch(() => undefined);
    throw error;
  }
  if (outcome !== "stored") await removeStoredMedia(root, written.key).catch(() => undefined);
  return outcome !== "refused";
}

/** Downloads a provider file once into the shared store. Never rehydrates an expired file. */
export async function archiveWhatsAppProviderMedia(
  prisma: PrismaClient,
  messageId: string,
  now: Date = new Date(),
  root: string = whatsappMediaRoot(),
): Promise<boolean> {
  const message = await prisma.whatsAppMessage.findUnique({
    where: { id: messageId },
    select: {
      providerMediaId: true,
      displayPayload: true,
      createdAt: true,
      connection: { select: { credentialCiphertext: true } },
    },
  });
  if (!message) return false;
  if (whatsappMediaExpiresAt(message.createdAt).getTime() <= now.getTime()) return false;
  const current = readMediaStore(message.displayPayload);
  if (current && mediaStoreExpired(current, now)) return false;
  if (current?.key && (await storedMediaExists(root, current.key))) return true;
  if (!message.providerMediaId || !message.connection.credentialCiphertext) return false;
  let accessToken: string;
  try {
    accessToken = decryptWhatsAppCredential(message.connection.credentialCiphertext);
  } catch {
    return false;
  }
  const provider = createWhatsAppProvider();
  const metadata = await provider.getMediaMetadata(accessToken, message.providerMediaId);
  if (!metadata.ok) return false;
  const downloaded = await provider.downloadMedia(accessToken, metadata.value.url);
  if (!downloaded.ok) return false;
  return archiveWhatsAppMediaBytes(
    prisma,
    messageId,
    downloaded.value.body,
    readVoiceNoteFlag(message.displayPayload),
    now,
    root,
  );
}

/**
 * Retries provider media that the webhook-time archive missed (provider outage, restart).
 * Bounded per cycle, capped attempts with backoff, and only inside the retention window
 * of an active, unsuspended Whapi connection.
 */
export async function recoverUnarchivedWhatsAppMedia(
  prisma: PrismaClient,
  log?: FastifyBaseLogger,
  now: Date = new Date(),
  root: string = whatsappMediaRoot(),
): Promise<{ archived: number; failed: number }> {
  const windowStart = new Date(now.getTime() - WHATSAPP_MEDIA_RETENTION_MS);
  const graceCutoff = new Date(now.getTime() - RECOVERY_GRACE_MS);
  const nowIso = now.toISOString();
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT m.id
    FROM whatsapp_messages m
    JOIN whatsapp_connections c ON c.id = m."connectionId"
    WHERE m."providerMediaId" IS NOT NULL
      AND m."messageType"::text IN (${Prisma.join([...WHATSAPP_PROTECTED_MEDIA_TYPES])})
      AND m."createdAt" > ${windowStart}
      AND m."createdAt" <= ${graceCutoff}
      AND (m."displayPayload" IS NULL OR m."displayPayload" -> 'mediaStore' IS NULL)
      AND COALESCE((m."displayPayload" #>> '{mediaArchive,attempts}')::int, 0) < ${RECOVERY_MAX_ATTEMPTS}
      AND COALESCE(m."displayPayload" #>> '{mediaArchive,nextAttemptAt}', '') <= ${nowIso}
      AND c.provider = 'WHAPI'
      AND c.status = 'LINKED'
      AND c."suspendedAt" IS NULL
      AND c."credentialCiphertext" IS NOT NULL
    ORDER BY m."createdAt"
    LIMIT ${RECOVERY_BATCH}
  `;
  let archived = 0;
  let failed = 0;
  for (const row of rows) {
    let ok = false;
    try {
      ok = await archiveWhatsAppProviderMedia(prisma, row.id, now, root);
    } catch (err) {
      log?.warn({ err, messageId: row.id }, "whatsapp-media: archive recovery attempt failed");
    }
    if (ok) {
      archived += 1;
      continue;
    }
    failed += 1;
    await recordArchiveAttempt(prisma, row.id, now);
  }
  return { archived, failed };
}

async function recordArchiveAttempt(prisma: PrismaClient, messageId: string, now: Date): Promise<void> {
  const row = await prisma.whatsAppMessage.findUnique({
    where: { id: messageId },
    select: { displayPayload: true },
  });
  const payload = asRecord(row?.displayPayload);
  const previous = asRecord(payload?.mediaArchive);
  const attempts = (typeof previous?.attempts === "number" ? previous.attempts : 0) + 1;
  const next = {
    attempts,
    lastAttemptAt: now.toISOString(),
    nextAttemptAt: new Date(now.getTime() + RECOVERY_BACKOFF_MS * attempts).toISOString(),
  };
  await prisma.$executeRaw`
    UPDATE whatsapp_messages
    SET "displayPayload" = jsonb_set(COALESCE("displayPayload", '{}'::jsonb), '{mediaArchive}', ${JSON.stringify(next)}::jsonb)
    WHERE id = ${messageId}
  `;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
