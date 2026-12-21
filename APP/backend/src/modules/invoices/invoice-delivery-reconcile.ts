import type { Prisma, PrismaClient } from "@prisma/client";
import { hashIdempotencyKey } from "src/modules/whatsapp/whatsapp.send.service";

/** A WHATSAPP delivery with no WhatsApp send reserved after this long never reached the provider. */
export const INVOICE_DELIVERY_INTERRUPTED_MS = 5 * 60_000;

type Db = PrismaClient | Prisma.TransactionClient;

export function invoiceWhatsAppSendKey(delivery: { id: string; idempotencyKey: string | null }): string {
  return delivery.idempotencyKey ?? `invoice-delivery:${delivery.id}`;
}

/**
 * Delivery status from the WhatsApp send reserved under the same idempotency key. The WhatsApp
 * attempt is reserved before the provider is contacted, so no attempt means nothing was sent.
 */
export async function invoiceDeliveryPatchFromSend(
  db: Db,
  delivery: { id: string; idempotencyKey: string | null; requestedByUserId: number; createdAt: Date },
  now: Date,
): Promise<Prisma.InvoiceDeliveryUpdateInput | null> {
  const attempt = await db.whatsAppOutboundAttempt.findUnique({
    where: {
      actorUserId_idempotencyKeyHash: {
        actorUserId: delivery.requestedByUserId,
        idempotencyKeyHash: hashIdempotencyKey(invoiceWhatsAppSendKey(delivery).trim()),
      },
    },
    select: {
      state: true,
      completedAt: true,
      providerMessageId: true,
      message: { select: { sendState: true, providerMessageId: true } },
    },
  });
  if (!attempt) {
    if (delivery.createdAt.getTime() > now.getTime() - INVOICE_DELIVERY_INTERRUPTED_MS) return null;
    return {
      status: "FAILED",
      failedAt: now,
      failureCode: "DELIVERY_INTERRUPTED",
      failureMessage: "Delivery stopped before WhatsApp was contacted",
    };
  }
  const state = attempt.message.sendState ?? attempt.state;
  const providerMessageId = attempt.message.providerMessageId ?? attempt.providerMessageId;
  if (state === "ACCEPTED") {
    return {
      status: "SENT",
      sentAt: attempt.completedAt ?? now,
      providerMessageId,
      failedAt: null,
      failureCode: null,
      failureMessage: null,
    };
  }
  if (state === "FAILED") {
    return { status: "FAILED", failedAt: attempt.completedAt ?? now, failureCode: "SEND_FAILED", failureMessage: "WhatsApp document send failed" };
  }
  if (state === "UNKNOWN") {
    return {
      status: "SENDING",
      failureCode: "SEND_UNKNOWN",
      failureMessage: "WhatsApp provider outcome is unknown; do not retry automatically with the same key",
    };
  }
  return null;
}

/** Settle WHATSAPP deliveries left PENDING/SENDING by an interrupted request. */
export async function reconcileInvoiceWhatsAppDeliveries(
  db: Db,
  invoiceId: string,
  now: Date = new Date(),
): Promise<void> {
  const rows = await db.invoiceDelivery.findMany({
    where: { invoiceId, channel: "WHATSAPP", status: { in: ["PENDING", "SENDING"] } },
    select: { id: true, idempotencyKey: true, requestedByUserId: true, createdAt: true, status: true, failureCode: true },
  });
  for (const row of rows) {
    const patch = await invoiceDeliveryPatchFromSend(db, row, now);
    if (!patch) continue;
    if (patch.status === row.status && (patch.failureCode ?? null) === row.failureCode) continue;
    await db.invoiceDelivery.updateMany({
      where: { id: row.id, status: { in: ["PENDING", "SENDING"] } },
      data: patch as Prisma.InvoiceDeliveryUpdateManyMutationInput,
    });
  }
}
