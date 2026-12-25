/**
 * Visual E2E only: ELITE TARS account in WAITING_OTP with an active LOGIN job.
 * Invoked from run-tars-visual-e2e.ts against haidara_test.
 */
import { randomUUID } from "node:crypto";
import dotenv from "dotenv";
import path from "node:path";

const backendRoot = path.resolve(__dirname, "..");
dotenv.config({ path: path.join(backendRoot, ".env") });

if (
  !process.env.TARS_SECRET_KEY?.trim() ||
  process.env.TARS_SECRET_KEY.trim().length < 32
) {
  process.env.TARS_SECRET_KEY = "visual-e2e-tars-secret-key-32chars!!";
}

const PORTAL = "TARS" as const;

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    console.error("DATABASE_URL is required");
    process.exit(1);
  }

  const { PrismaClient } = await import("@prisma/client");
  const { PrismaPg } = await import("@prisma/adapter-pg");
  const { createPortalAccountService } = await import(
    "src/modules/integrations/tars-portal/portal-account.service"
  );
  const { encryptTarsPortalPayload } = await import(
    "src/modules/integrations/tars-portal/tars-portal-crypto"
  );

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: databaseUrl }),
  });
  try {
    const elite = await prisma.operatingCompany.findUniqueOrThrow({
      where: { code: "ELITE" },
      select: { id: true },
    });
    const companyId = elite.id;

    const accounts = createPortalAccountService(prisma);
    await accounts.upsertAccount(companyId, PORTAL, { enabled: true, dryRun: false });
    await accounts.setCredentials(companyId, PORTAL, {
      username: "portal-user",
      password: "visual-portal-pass",
    });

    const jobId = randomUUID();
    const challengeId = randomUUID();
    const workerId = "tars-visual-e2e-seed";
    const otpExpiresAt = new Date(Date.now() + 15 * 60 * 1000);
    await prisma.tarsPortalJob.deleteMany({
      where: { companyId, portal: PORTAL, kind: "LOGIN" },
    });
    const now = new Date();
    await prisma.tarsPortalJob.create({
      data: {
        id: jobId,
        companyId,
        portal: PORTAL,
        kind: "LOGIN",
        status: "WAITING_OTP",
        attempt: 0,
        lockedBy: workerId,
        lockedAt: now,
        heartbeatAt: now,
        dedupeKey: `tars-visual-e2e-login:${Date.now()}`,
        payload: { visualE2e: true },
      },
    });
    await prisma.tarsPortalAccount.update({
      where: { companyId_portal: { companyId, portal: PORTAL } },
      data: {
        sessionStatus: "WAITING_OTP",
        loginOtpExpiresAt: otpExpiresAt,
        leaseOwner: workerId,
        leaseExpiresAt: otpExpiresAt,
        loginOtpEncrypted: encryptTarsPortalPayload(
          JSON.stringify({
            companyId,
            portal: PORTAL,
            attempt: 0,
            jobId,
            workerId,
            challengeId,
            state: "pending",
          }),
        ),
        lastFailureCode: null,
        egressConfig: {
          lastSuccessAt: new Date().toISOString(),
          lastWorkerId: workerId,
          lastErrorCode: null,
        },
      },
    });
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});