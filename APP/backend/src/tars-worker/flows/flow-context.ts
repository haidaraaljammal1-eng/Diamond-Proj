import type { PrismaClient } from "@prisma/client";
import type { TarsWorkerTransport } from "src/tars-worker/transport/transport";
import type { NotifyService } from "src/plugins/notifications";
import type { LoginOtpSource } from "src/tars-worker/login-otp-source";

export interface PortalFlowContext {
  transport: TarsWorkerTransport;
  workerId: string;
  prisma?: PrismaClient;
  notify?: NotifyService;
  otpSource?: LoginOtpSource;
}