import type { PrismaClient, TarsPortalKind } from "@prisma/client";
import { createStaffHandoffOtpSource } from "src/tars-worker/staff-handoff-otp-source";

export interface LoginOtpSource {
  waitForCode(input: {
    companyId: number;
    portal: TarsPortalKind;
    binding: import("../modules/integrations/tars-portal/portal-login-otp").OtpBinding;
    timeoutMs: number;
    pollIntervalMs: number;
  }): Promise<string | null>;
}

export function createLoginOtpSource(prisma: PrismaClient): LoginOtpSource {
  return createStaffHandoffOtpSource(prisma);
}
