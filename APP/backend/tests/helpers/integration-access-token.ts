import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "@prisma/client";
import { generateOpaqueToken, hashToken, newFamilyId } from "src/lib/security/tokens";

/**
 * Staff integration tests must issue access tokens backed by a live AuthSession
 * (`sid` claim). Bare `app.jwt.sign({ sub })` tokens are rejected by verifyToken.
 */
export async function signIntegrationAccessToken(
  app: FastifyInstance,
  prisma: PrismaClient,
  userId: number,
): Promise<string> {
  const refreshExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const session = await prisma.authSession.create({
    data: {
      userId,
      familyId: newFamilyId(),
      refreshTokenHash: hashToken(generateOpaqueToken()),
      expiresAt: refreshExpiresAt,
    },
  });
  return app.jwt.sign({ sub: userId, sid: session.id, type: "access" });
}