import { test } from "node:test";
import assert from "node:assert/strict";
import { createAuthService } from "src/modules/auth/auth.service";

function fakeFastify(userStatus: string) {
  const updates: Array<Record<string, unknown>> = [];
  const tokenRecord = {
    id: 1,
    userId: 7,
    scope: "PASSWORD_RESET",
    usedAt: null,
    expiresAt: new Date(Date.now() + 60_000),
  };
  const tx = {
    securityToken: {
      update: async () => ({}),
    },
    user: {
      update: async (args: { data: Record<string, unknown> }) => {
        updates.push(args.data);
        return {};
      },
    },
    authSession: {
      updateMany: async () => ({}),
    },
  };
  const prisma = {
    securityToken: {
      findUnique: async () => ({ ...tokenRecord, scope: tokenRecord.scope }),
    },
    $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
  };
  const fastify = {
    prisma,
    jwt: { sign: () => "token" },
    mailer: { send: async () => ({ status: "SKIPPED" }) },
    log: { warn: () => undefined },
  };
  return { fastify, updates, tokenRecord, userStatus };
}

test("password reset redemption never changes account status", async () => {
  const { fastify, updates, tokenRecord } = fakeFastify("SUSPENDED");
  const svc = createAuthService(fastify as never);
  await svc.confirmPasswordReset({ token: "raw-token", newPassword: "long-enough-password" });
  assert.equal(updates.length, 1);
  assert.ok(!("status" in updates[0]!), "reset must not touch user.status");
  assert.ok(typeof updates[0]!.passwordHash === "string");
  assert.equal(tokenRecord.scope, "PASSWORD_RESET");
});

test("account setup redemption still activates the pending account", async () => {
  const { fastify, updates, tokenRecord } = fakeFastify("PENDING");
  tokenRecord.scope = "ACCOUNT_SETUP";
  const svc = createAuthService(fastify as never);
  await svc.setupAccount({ token: "raw-token", password: "long-enough-password" });
  assert.equal(updates.length, 1);
  assert.equal(updates[0]!.status, "ACTIVE");
});
