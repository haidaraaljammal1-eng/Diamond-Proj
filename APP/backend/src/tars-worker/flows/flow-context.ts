import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "@prisma/client";
import type { TarsWorkerTransport } from "src/tars-worker/transport/transport";
import type { NotifyService } from "src/plugins/notifications";
import type { LoginOtpSource } from "src/tars-worker/login-otp-source";

export interface PortalFlowContext {
  transport: TarsWorkerTransport;
  workerId: string;
  /** Device UUID from worker binding; required for acceptance authorization. */
  boundDeviceId?: string;
  prisma?: PrismaClient;
  app?: FastifyInstance;
  notify?: NotifyService;
  otpSource?: LoginOtpSource;
}