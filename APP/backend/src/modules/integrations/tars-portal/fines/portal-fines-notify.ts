import type { PrismaClient, TarsFineSyncKind } from "@prisma/client";
import { PERMISSIONS } from "src/constants/permissions";
import { notificationService } from "src/modules/notification-delivery/notification.service";
import type { NotifyService } from "src/plugins/notifications";

const EVENT_KEY = "tars.unmatched_rows";

async function tarsOperateUserIds(prisma: PrismaClient): Promise<number[]> {
  const users = await prisma.user.findMany({
    where: {
      status: "ACTIVE",
      roles: {
        some: {
          role: {
            permissions: {
              some: { permission: { key: PERMISSIONS.TARS_OPERATE } },
            },
          },
        },
      },
    },
    select: { id: true },
  });
  return users.map((u) => u.id);
}

export async function notifyTarsUnmatchedRows(
  prisma: PrismaClient,
  notify: NotifyService | undefined,
  input: {
    companyId: number;
    companyName: string;
    syncKind: TarsFineSyncKind;
    unmatchedCount: number;
    ambiguousCount: number;
  },
): Promise<void> {
  if (input.unmatchedCount <= 0 && input.ambiguousCount <= 0) return;
  const userIds = await tarsOperateUserIds(prisma);
  if (userIds.length === 0) return;

  const title = "TARS portal fines need review";
  const body = `${input.companyName}: ${input.unmatchedCount} unmatched, ${input.ambiguousCount} ambiguous ${input.syncKind} rows.`;

  const dedupeKey = `${EVENT_KEY}:${input.companyId}:${input.syncKind}:${input.unmatchedCount}:${input.ambiguousCount}`;
  if (notify) {
    await notify.send({
      eventKey: EVENT_KEY,
      userIds,
      title,
      body,
      data: {
        companyId: input.companyId,
        syncKind: input.syncKind,
        unmatchedCount: input.unmatchedCount,
        ambiguousCount: input.ambiguousCount,
      },
      dedupeKeyPrefix: dedupeKey,
    });
  }

  void notificationService.send({
    title,
    message: body,
    inAppDedupeKey: dedupeKey,
  });
}