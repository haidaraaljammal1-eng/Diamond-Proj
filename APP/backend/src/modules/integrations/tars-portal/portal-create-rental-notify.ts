import type { PrismaClient } from "@prisma/client";
import { notificationService } from "src/modules/notification-delivery/notification.service";
import type { NotifyService } from "src/plugins/notifications";
import { tarsOperateUserIds } from "src/modules/integrations/tars-portal/portal-login-notify";

const EVENT_KEY = "tars.create_rental_attention";

export type CreateRentalAttentionReason = "MISSING_INPUT" | "ENQUEUE_FAILED";

/**
 * Loud alerting for the single-job CREATE_RENTAL path. A TARS failure must
 * never block or fail Car-Out, so failures surface here instead: in-app +
 * notification-service alerts to every TARS_OPERATE user.
 */
export async function notifyTarsCreateRentalAttention(
  prisma: PrismaClient,
  notify: NotifyService | undefined,
  input: {
    companyId: number;
    contractId: string;
    contractNumber?: string | null;
    jobId?: string | null;
    reason: CreateRentalAttentionReason;
    missing?: string[];
    errorCode?: string | null;
  },
): Promise<void> {
  const userIds = await tarsOperateUserIds(prisma);
  if (userIds.length === 0) return;

  const label = input.contractNumber ?? input.contractId;
  const title =
    input.reason === "MISSING_INPUT"
      ? "TARS rental creation needs input"
      : "TARS rental creation failed to enqueue";
  const detail =
    input.reason === "MISSING_INPUT"
      ? `Missing: ${(input.missing ?? []).join(", ") || "unknown"}`
      : `Error: ${input.errorCode ?? "unknown"}`;
  const body = `Contract ${label}: CREATE_RENTAL ${input.reason === "MISSING_INPUT" ? "is waiting for input" : "could not be queued after Car-Out"}. ${detail}`;

  const dedupe = `${EVENT_KEY}:${input.contractId}:${input.reason}:${input.jobId ?? "none"}`;
  if (notify) {
    await notify.send({
      eventKey: EVENT_KEY,
      userIds,
      title,
      body,
      data: {
        companyId: input.companyId,
        contractId: input.contractId,
        jobId: input.jobId ?? null,
        reason: input.reason,
        missing: input.missing ?? [],
      },
      dedupeKeyPrefix: dedupe,
    });
  }

  void notificationService.send({ title, message: body, inAppDedupeKey: dedupe });
}
