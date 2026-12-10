import assert from "node:assert/strict";
import { test } from "node:test";
import jwt from "@fastify/jwt";
import Fastify, { type FastifyRequest } from "fastify";
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from "fastify-type-provider-zod";
import { globalErrorHandler } from "src/lib/errors/error-handler";
import authUserRoutes from "src/modules/auth/routes/user/route";
import { userHook } from "src/services/roles/user/hook";
import type { AuditContext } from "src/types/fastify";

/**
 * In-memory stand-in for Prisma. This file must not open DATABASE_URL.
 * The JWT secret below is a test fixture, not a deployed secret.
 */
const JWT_SECRET = "unit-test-jwt-access-secret-32b";

type SessionRow = {
  id: string;
  userId: number;
  revokedAt: Date | null;
  expiresAt: Date;
};

function storedUser(id: number, email: string) {
  const now = new Date();
  return {
    id,
    email,
    name: email,
    status: "ACTIVE" as const,
    lastSeenAt: now,
    twoFactorEnabled: false,
    createdAt: now,
    updatedAt: now,
    roles: [],
    departmentAssignments: [],
    branchAssignments: [],
  };
}

async function buildLogoutApp(sessions: Map<string, SessionRow>, audits: string[]) {
  const users = new Map([
    [7, storedUser(7, "logout-unit@test")],
    [8, storedUser(8, "other-user@test")],
  ]);
  const prisma = {
    authSession: {
      async findUnique(args: { where: { id: string } }) {
        const row = sessions.get(args.where.id);
        if (!row) return null;
        return {
          userId: row.userId,
          revokedAt: row.revokedAt,
          expiresAt: row.expiresAt,
        };
      },
      async updateMany(args: {
        where: { id: string; userId: number };
        data: { revokedAt: Date };
      }) {
        const row = sessions.get(args.where.id);
        if (!row || row.userId !== args.where.userId || row.revokedAt !== null) {
          return { count: 0 };
        }
        row.revokedAt = args.data.revokedAt;
        return { count: 1 };
      },
    },
    user: {
      async findUnique(args: { where: { id: number } }) {
        return users.get(args.where.id) ?? null;
      },
      async findUniqueOrThrow(args: { where: { id: number } }) {
        const user = users.get(args.where.id);
        if (!user) throw new Error("logout unit test user is missing");
        return user;
      },
      async update() {
        throw new Error("logout unit test must not write users");
      },
    },
    auditLog: {
      async create() {
        throw new Error("logout unit test must not write audit logs");
      },
    },
  };

  const app = Fastify({ logger: false }).withTypeProvider<ZodTypeProvider>();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(globalErrorHandler);
  app.decorate("prisma", prisma as never);
  app.decorateRequest("auditContext", null);
  app.decorateRequest(
    "setAudit",
    function (this: FastifyRequest, partial: Partial<AuditContext>) {
      const ctx: AuditContext = this.auditContext ?? (this.auditContext = {});
      Object.assign(ctx, partial);
      if (partial.action) audits.push(partial.action);
    },
  );
  app.addHook("onRequest", async (request) => {
    request.language = "en";
  });
  await app.register(jwt, { secret: JWT_SECRET });
  await app.register(
    async (instance) => {
      userHook(instance);
      await instance.register(authUserRoutes);
    },
    { prefix: "/auth" },
  );
  await app.ready();
  return app;
}

function seedSessions(): Map<string, SessionRow> {
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
  return new Map<string, SessionRow>([
    ["session-target", { id: "session-target", userId: 7, revokedAt: null, expiresAt }],
    ["session-other", { id: "session-other", userId: 8, revokedAt: null, expiresAt }],
  ]);
}

test("POST /auth/logout reaches the handler and revokes only that session", async () => {
  const sessions = seedSessions();
  const audits: string[] = [];
  const app = await buildLogoutApp(sessions, audits);
  try {
    const token = app.jwt.sign({ sub: 7, sid: "session-target", type: "access" });
    const authorization = `Bearer ${token}`;

    const emptyJson = await app.inject({
      method: "POST",
      url: "/auth/logout",
      headers: { authorization, "content-type": "application/json" },
      payload: "",
    });
    assert.equal(emptyJson.statusCode, 400);
    assert.equal(sessions.get("session-target")?.revokedAt, null);
    assert.deepEqual(audits, []);

    const logout = await app.inject({
      method: "POST",
      url: "/auth/logout",
      headers: { authorization },
    });
    assert.equal(logout.statusCode, 200);
    const body = logout.json() as { data?: { message?: string } };
    assert.equal(typeof body.data?.message, "string");
    assert.ok(body.data?.message);
    assert.ok(sessions.get("session-target")?.revokedAt instanceof Date);
    assert.equal(sessions.get("session-other")?.revokedAt, null);
    assert.deepEqual(audits, ["auth.logout"]);
  } finally {
    await app.close();
  }
});

test("revoked token returns 401 and the other user's session stays usable", async () => {
  const sessions = seedSessions();
  const audits: string[] = [];
  const app = await buildLogoutApp(sessions, audits);
  try {
    const revokedToken = app.jwt.sign({ sub: 7, sid: "session-target", type: "access" });
    const otherToken = app.jwt.sign({ sub: 8, sid: "session-other", type: "access" });

    const logout = await app.inject({
      method: "POST",
      url: "/auth/logout",
      headers: { authorization: `Bearer ${revokedToken}` },
    });
    assert.equal(logout.statusCode, 200);
    assert.equal(audits.length, 1);

    const revokedMe = await app.inject({
      method: "GET",
      url: "/auth/me",
      headers: { authorization: `Bearer ${revokedToken}` },
    });
    assert.equal(revokedMe.statusCode, 401);
    const revokedBody = revokedMe.json() as { error?: { code?: string } };
    assert.equal(revokedBody.error?.code, "TOKEN_INVALID");

    const otherMe = await app.inject({
      method: "GET",
      url: "/auth/me",
      headers: { authorization: `Bearer ${otherToken}` },
    });
    assert.equal(otherMe.statusCode, 200);
    const otherBody = otherMe.json() as { data?: { id?: number; email?: string } };
    assert.equal(otherBody.data?.id, 8);
    assert.equal(otherBody.data?.email, "other-user@test");
    assert.equal(sessions.get("session-other")?.revokedAt, null);
    assert.equal(sessions.get("session-other")?.userId, 8);
  } finally {
    await app.close();
  }
});
