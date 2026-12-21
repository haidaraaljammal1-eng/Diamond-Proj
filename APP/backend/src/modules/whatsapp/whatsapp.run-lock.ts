import type { PrismaClient } from "@prisma/client";
import { advisoryLockKey } from "src/lib/db/advisory-lock";

export type WhatsAppRunLockResult<T> = { acquired: false } | { acquired: true; value: T };

/**
 * Single-holder job lock on one pinned connection. The transaction-scoped advisory lock
 * is released by COMMIT/ROLLBACK, so it cannot leak onto another pooled connection the
 * way a session lock + separate unlock can. `run` uses the regular client; the open
 * transaction only holds the lock.
 */
export async function withWhatsAppRunLock<T>(
  prisma: PrismaClient,
  namespace: string,
  entityId: string,
  timeoutMs: number,
  run: () => Promise<T>,
): Promise<WhatsAppRunLockResult<T>> {
  const [lockA, lockB] = advisoryLockKey(namespace, entityId);
  return prisma.$transaction(
    async (tx) => {
      const rows = await tx.$queryRaw<Array<{ acquired: boolean }>>`
        SELECT pg_try_advisory_xact_lock(${lockA}::integer, ${lockB}::integer) AS acquired
      `;
      if (rows[0]?.acquired !== true) return { acquired: false } as const;
      return { acquired: true, value: await run() } as const;
    },
    { maxWait: 10_000, timeout: timeoutMs },
  );
}
