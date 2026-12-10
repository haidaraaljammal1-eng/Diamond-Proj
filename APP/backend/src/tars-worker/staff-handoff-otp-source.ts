import type { PrismaClient, TarsPortalKind } from "@prisma/client";
import type { LoginOtpSource } from "src/tars-worker/login-otp-source";
import { peekLoginOtp, consumeLoginOtp } from "src/modules/integrations/tars-portal/portal-login-otp";

export function createStaffHandoffOtpSource(prisma: PrismaClient): LoginOtpSource {
  return {
    async waitForCode(input) {
      const deadline = Date.now() + input.timeoutMs;
      while (Date.now() < deadline) {
        const code = await peekLoginOtp(prisma, input.companyId, input.portal);
        if (code) {
          const consumed = await consumeLoginOtp(prisma, input.companyId, input.portal);
          return consumed;
        }
        await new Promise((r) => setTimeout(r, input.pollIntervalMs));
      }
      return null;
    },
  };
}