import type { PrismaClient } from "@prisma/client";
import { WHATSAPP_HISTORY_SYNC_LOCK_NS } from "src/modules/whatsapp/whatsapp.constants";
import { withWhatsAppRunLock, type WhatsAppRunLockResult } from "src/modules/whatsapp/whatsapp.run-lock";

/** Upper bound for one history batch while the run lock is held. */
export const WHATSAPP_HISTORY_SYNC_LOCK_TIMEOUT_MS = 15 * 60_000;

export function withHistorySyncRunLock<T>(
  prisma: PrismaClient,
  runId: string,
  run: () => Promise<T>,
): Promise<WhatsAppRunLockResult<T>> {
  return withWhatsAppRunLock(prisma, WHATSAPP_HISTORY_SYNC_LOCK_NS, runId, WHATSAPP_HISTORY_SYNC_LOCK_TIMEOUT_MS, run);
}
