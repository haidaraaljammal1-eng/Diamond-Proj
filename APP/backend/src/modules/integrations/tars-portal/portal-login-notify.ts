import type { PrismaClient, TarsPortalKind } from "@prisma/client";
import { PERMISSIONS } from "src/constants/permissions";
import { notificationService } from "src/modules/notification-delivery/notification.service";
import type { NotifyService } from "src/plugins/notifications";

const EVENT_KEY = "tars.login_otp_required";

export async function tarsOperateUserIds(prisma: PrismaClient): Promise<number[]> {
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

export async function notifyTarsLoginOtpRequired(
  prisma: PrismaClient,
  notify: NotifyService | undefined,
  input: { companyId: number; portal: TarsPortalKind; jobId: string; companyName: string },
): Promise<void> {
  const userIds = await tarsOperateUserIds(prisma);
  if (userIds.length === 0) return;

  const title = "TARS portal login OTP required";
  const body = `Enter the login OTP for ${input.companyName} (${input.portal}).`;

  if (notify) {
    await notify.send({
      eventKey: EVENT_KEY,
      userIds,
      title,
      body,
      data: { companyId: input.companyId, portal: input.portal, jobId: input.jobId },
      dedupeKeyPrefix: `${EVENT_KEY}:${input.companyId}:${input.portal}:${input.jobId}`,
    });
  }

  void notificationService.send({
    title,
    message: body,
    inAppDedupeKey: `${EVENT_KEY}:${input.companyId}:${input.portal}:${input.jobId}`,
  });
}