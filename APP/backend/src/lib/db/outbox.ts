import type { Prisma } from "@prisma/client";
import type { Tx } from "src/lib/db/transaction";
import { isUniqueViolation } from "src/lib/db/prisma-error";

/**
 * Transactional-outbox producer. Call INSIDE the same transaction as the business
 * state change so the event can never be lost on crash. `dedupeKey` is unique, so
 * re-running a producer (or retrying a transaction) never writes a duplicate event.
 * Payload MUST carry ids only — no PII / free text / tokens.
 */
export interface OutboxEventInput {
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  dedupeKey: string;
  payload: Record<string, unknown>;
  availableAt?: Date;
}

export async function writeOutboxEvent(
  tx: Tx,
  input: OutboxEventInput,
): Promise<{ id: number } | null> {
  try {
    const row = await tx.domainOutboxEvent.create({
      data: {
        eventType: input.eventType,
        aggregateType: input.aggregateType,
        aggregateId: input.aggregateId,
        dedupeKey: input.dedupeKey,
        payload: input.payload as Prisma.InputJsonValue,
        availableAt: input.availableAt,
      },
      select: { id: true },
    });
    return row;
  } catch (err) {
    // A duplicate event (same dedupeKey) is a no-op — the event is already durable.
    if (!isUniqueViolation(err)) throw err;
    return null;
  }
}

/**
 * PostgreSQL `ON CONFLICT DO NOTHING` — safe inside transactions without relying on
 * catch-and-ignore for unique violations on producers that must never abort the tx.
 */
export async function writeOutboxEventOnConflictDoNothing(
  tx: Tx,
  input: OutboxEventInput,
): Promise<{ id: number } | null> {
  const availableAt = input.availableAt ?? new Date();
  const rows = await tx.$queryRaw<{ id: number }[]>`
    INSERT INTO domain_outbox_events (
      "eventType",
      "aggregateType",
      "aggregateId",
      payload,
      "dedupeKey",
      status,
      "availableAt"
    )
    VALUES (
      ${input.eventType},
      ${input.aggregateType},
      ${input.aggregateId},
      ${JSON.stringify(input.payload)}::jsonb,
      ${input.dedupeKey},
      'PENDING'::"OutboxStatus",
      ${availableAt}
    )
    ON CONFLICT ("dedupeKey") DO NOTHING
    RETURNING id
  `;
  return rows[0] ?? null;
}
