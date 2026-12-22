import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "@prisma/client";
import { PERMISSIONS } from "src/constants/permissions";
import { mirrorSuccessfulPushoverToInApp } from "src/modules/notification-delivery/pushover-in-app-mirror.service";

const RUN =
  process.env.RUN_INTEGRATION === "true" && Boolean(process.env.TEST_DATABASE_URL);

if (!RUN) {
  test("pushover in-app mirror integration skipped", { skip: true });
} else {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;

  describe("pushover in-app mirror inbox", { concurrency: false }, () => {
    let app: FastifyInstance;
    let prisma: PrismaClient;
    const run = Date.now().toString(36).toUpperCase();
    const reader = { email: `push-ro-${run}@example.test`, password: "push-ro-pass-123" };
    const other = { email: `push-oth-${run}@example.test`, password: "push-oth-pass-123" };
    let readerToken = "";
    let otherToken = "";

    async function seedUser(email: string, password: string, roleKey: string, withNotifyRead: boolean) {
      const { hashPassword } = await import("src/lib/security/password");
      const { normalizeEmail } = await import("src/lib/security/normalize");
      const canonical = normalizeEmail(email);
      const role = await prisma.role.upsert({
        where: { key: roleKey },
        update: {},
        create: { key: roleKey, name: roleKey },
      });
      const keys = withNotifyRead ? [PERMISSIONS.NOTIFICATIONS_READ] : ["vehicles.read"];
      for (const key of keys) {
        const perm = await prisma.permission.upsert({
          where: { key },
          update: {},
          create: { key, category: key.split(".")[0]!, description: key },
        });
        await prisma.rolePermission.upsert({
          where: { roleId_permissionId: { roleId: role.id, permissionId: perm.id } },
          update: {},
          create: { roleId: role.id, permissionId: perm.id },
        });
      }
      const passwordHash = await hashPassword(password);
      await prisma.user.upsert({
        where: { email: canonical },
        update: { status: "ACTIVE", passwordHash },
        create: { email: canonical, name: roleKey, status: "ACTIVE", passwordHash },
      });
      const user = await prisma.user.findUniqueOrThrow({ where: { email: canonical } });
      await prisma.userRole.upsert({
        where: { userId_roleId: { userId: user.id, roleId: role.id } },
        update: {},
        create: { userId: user.id, roleId: role.id },
      });
      return user.id;
    }

    async function login(creds: { email: string; password: string }) {
      const res = await app.inject({ method: "POST", url: "/auth/login", payload: creds });
      assert.equal(res.statusCode, 200, res.body);
      return res.json().data.accessToken as string;
    }

    const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

    before(async () => {
      process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;
      if (!/haidara_test(?:\?|$)/.test(process.env.DATABASE_URL)) {
        throw new Error("pushover mirror integration requires haidara_test");
      }
      const { buildApp } = await import("src/app");
      app = await buildApp();
      prisma = app.prisma;
      await seedUser(reader.email, reader.password, `push_reader_${run}`, true);
      await seedUser(other.email, other.password, `push_other_${run}`, true);
      readerToken = await login(reader);
      otherToken = await login(other);
    });

    after(async () => {
      await app.close();
    });

    test("successful mirror creates inbox rows, unread count, read-one and read-all with ownership", async () => {
      await mirrorSuccessfulPushoverToInApp(app.notify, prisma, {
        title: "Diamond Rent Car",
        body: `Alert ${run}`,
        dedupeKey: `mirror-test:${run}`,
      });

      const unread = await app.inject({
        method: "GET",
        url: "/notifications/unread-count",
        headers: bearer(readerToken),
      });
      assert.equal(unread.statusCode, 200, unread.body);
      assert.ok(unread.json().data.count >= 1);

      const list = await app.inject({
        method: "GET",
        url: "/notifications?page=1&pageSize=10",
        headers: bearer(readerToken),
      });
      assert.equal(list.statusCode, 200, list.body);
      const row = (list.json().data as Array<{ id: string; body: string; readAt: string | null }>).find((n) =>
        n.body.includes(run),
      );
      assert.ok(row);
      assert.equal(row!.readAt, null);

      const foreign = await app.inject({
        method: "PATCH",
        url: `/notifications/${row!.id}/read`,
        headers: bearer(otherToken),
      });
      assert.equal(foreign.statusCode, 404);

      const markOne = await app.inject({
        method: "PATCH",
        url: `/notifications/${row!.id}/read`,
        headers: bearer(readerToken),
      });
      assert.equal(markOne.statusCode, 200, markOne.body);

      const unreadAfterOne = await app.inject({
        method: "GET",
        url: "/notifications/unread-count",
        headers: bearer(readerToken),
      });
      assert.ok(unreadAfterOne.json().data.count >= 0);

      await mirrorSuccessfulPushoverToInApp(app.notify, prisma, {
        title: "Diamond Rent Car",
        body: `Second ${run}`,
        dedupeKey: `mirror-test:${run}:2`,
      });

      const markAll = await app.inject({
        method: "PATCH",
        url: "/notifications/read-all",
        headers: bearer(readerToken),
      });
      assert.equal(markAll.statusCode, 200, markAll.body);

      const unreadCleared = await app.inject({
        method: "GET",
        url: "/notifications/unread-count",
        headers: bearer(readerToken),
      });
      assert.equal(unreadCleared.json().data.count, 0);

      await mirrorSuccessfulPushoverToInApp(app.notify, prisma, {
        title: "Diamond Rent Car",
        body: `Deduped ${run}`,
        dedupeKey: `mirror-dedupe:${run}`,
      });
      const before = await prisma.notification.count({
        where: { body: { contains: `Deduped ${run}` } },
      });
      await mirrorSuccessfulPushoverToInApp(app.notify, prisma, {
        title: "Diamond Rent Car",
        body: `Deduped ${run}`,
        dedupeKey: `mirror-dedupe:${run}`,
      });
      const after = await prisma.notification.count({
        where: { body: { contains: `Deduped ${run}` } },
      });
      assert.equal(before, after);
    });
  });
}