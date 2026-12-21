import type { PrismaClient } from "@prisma/client";
import type { FastifyBaseLogger } from "fastify";
import { recoverUnarchivedWhatsAppMedia } from "src/modules/whatsapp/whatsapp.media-archive";
import { cleanupExpiredWhatsAppMedia } from "src/modules/whatsapp/whatsapp.media-retention";
import { whatsappMediaRoot } from "src/modules/whatsapp/whatsapp.media-store";
import { withWhatsAppRunLock } from "src/modules/whatsapp/whatsapp.run-lock";

const LOCK_NAMESPACE = "whatsapp_media_cleanup";
const LOCK_ENTITY = "cycle";
const LOCK_TIMEOUT_MS = 10 * 60_000;

export type WhatsAppMediaCleanupResult = {
  skipped: boolean;
  expired: number;
  recovered: number;
};

/**
 * Bounded backlog drain plus a bounded archive-recovery pass, under one transaction-scoped
 * advisory lock so overlapping API replicas and the worker never run it concurrently.
 */
export async function runWhatsAppMediaCleanupCycle(
  prisma: PrismaClient,
  log?: FastifyBaseLogger,
  now: Date = new Date(),
  root: string = whatsappMediaRoot(),
): Promise<WhatsAppMediaCleanupResult> {
  const locked = await withWhatsAppRunLock(prisma, LOCK_NAMESPACE, LOCK_ENTITY, LOCK_TIMEOUT_MS, async () => {
    let total = 0;
    for (let batch = 0; batch < 50; batch += 1) {
      const { expired } = await cleanupExpiredWhatsAppMedia(prisma, now, root);
      total += expired;
      if (expired === 0) break;
    }
    const recovery = await recoverUnarchivedWhatsAppMedia(prisma, log, now, root);
    return { expired: total, recovered: recovery.archived };
  });
  if (!locked.acquired) {
    log?.debug("whatsapp-media: cleanup skipped (another instance holds the lock)");
    return { skipped: true, expired: 0, recovered: 0 };
  }
  return { skipped: false, ...locked.value };
}
