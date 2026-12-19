import { after, before, beforeEach, describe, test } from "node:test";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { hashToken } from "src/lib/security/tokens";
import { slot } from "src/modules/integrations/tars-portal/salik/read-model";
import { companyId } from "tests/helpers/operating-company";
import { buildWorkerDbApp } from "src/tars-worker/transport/db.transport";

const RUN =
  process.env.RUN_INTEGRATION === "true" &&
  Boolean(process.env.TEST_DATABASE_URL) &&
  new URL(process.env.TEST_DATABASE_URL!).hostname === "127.0.0.1";

function salikWindow(now: number) {
  const hourStart = Math.floor(now / 3_600_000) * 3_600_000;
  // begin rejects the last four Dubai-scheduled minutes of each UTC hour.
  return hourStart + 3_300_000;
}

function pendingRow(ref: string, due: number) {
  return {
    ref,
    plate: "AB 123",
    at: "12 ديسمبر 2026 10:00:00 ص",
    place: "Gate",
    amount: due,
    due,
    expires: "29 ديسمبر 2026 11:59:59 ص",
    emirate: "أبوظبي",
  };
}

function parkingRow(ref: string, amount: number, due: number, paid: number) {
  return {
    ref,
    plate: "CD 456",
    at: "12 ديسمبر 2026",
    place: "موقف · A1",
    amount,
    due,
    paid,
    duration: "2",
  };
}

if (!RUN) {
  test("salik read pipeline skipped (RUN_INTEGRATION + 127.0.0.1 TEST_DATABASE_URL)", { skip: true });
} else {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;
  process.env.SCHEDULER_ENABLED = "false";
  process.env.TARS_PORTAL_ENABLED = "true";
  process.env.SALIK_READ_ENABLED = "true";
  process.env.TARS_SECRET_KEY =
    process.env.TARS_SECRET_KEY?.trim() || "integration-test-tars-secret-key-32c";
  process.env.EMAIL_ENABLED = "false";
  process.env.PUSHOVER_ENABLED = "false";

  describe("salik read pipeline", { concurrency: false }, () => {
    let app: FastifyInstance;
    let eliteId = 0;
    let uniqueId = 0;
    let workerKey = "";
    let workerId = "";
    let device = randomUUID();
    let prefix = "";
    const officeIp = "192.0.2.55";
    const eliteAccount = "7000001";
    const uniqueAccount = "8000002";

    before(async () => {
      app = await buildWorkerDbApp();
      eliteId = await companyId(app.prisma, "ELITE");
      uniqueId = await companyId(app.prisma, "UNIQUE");
      prefix = `cxk_${randomBytes(4).toString("hex")}`;
      const secret = randomBytes(24).toString("hex");
      workerKey = `${prefix}.${secret}`;
      workerId = `${device}.${randomUUID()}`;
      await app.prisma.apiKey.create({
        data: {
          name: `salik-pipeline-${prefix}`,
          prefix,
          secretHash: hashToken(workerKey),
          scopes: ["tars.worker"],
          allBranches: true,
        },
      });
      const accounts = (await import("src/modules/integrations/tars-portal/portal-account.service"))
        .createPortalAccountService(app.prisma);
      for (const [id, portal] of [
        [eliteId, "ELITE"],
        [uniqueId, "UNIQUE"],
      ] as const) {
        await accounts.upsertAccount(id, "SALIK", { enabled: true, dryRun: false });
        await accounts.setCredentials(id, "SALIK", {
          username: `salik-${portal.toLowerCase()}`,
          password: "synthetic",
        });
      }
      process.env.TARS_UAE_DEVICES = JSON.stringify([
        {
          device,
          prefix,
          company: eliteId,
          mode: "LIVE_READ_ONLY",
          salikCompanies: [eliteId, uniqueId],
        },
      ]);
    });

    after(async () => {
      await app.close();
    });

    beforeEach(async () => {
      for (const companyId of [eliteId, uniqueId]) {
        await app.prisma.tarsPortalAccount.updateMany({
          where: { companyId, portal: "SALIK" },
          data: { leaseOwner: null, leaseExpiresAt: null },
        });
        const account = await app.prisma.tarsPortalAccount.findFirst({
          where: { companyId, portal: "SALIK" },
          select: { id: true },
        });
        if (account) {
          await app.prisma.salikNoticeKey.deleteMany({ where: { accountId: account.id } });
          await app.prisma.salikAccountRead.deleteMany({ where: { accountId: account.id } });
        }
      }
    });

    function grantKey(companyId: number, account: string) {
      return createHash("sha256").update(`${companyId}:${account}`).digest("hex");
    }

    function bindGrant(companyId: number, code: "ELITE" | "UNIQUE", account: string) {
      const now = Date.now();
      process.env.SALIK_READ_GRANTS = JSON.stringify([
        {
          device,
          prefix,
          companyId,
          code,
          account,
          ip: officeIp,
          expires: new Date(now + 3_600_000).toISOString(),
        },
      ]);
    }

    function salikPost(path: "begin" | "finish", body: object) {
      return app.inject({
        method: "POST",
        url: `/api/v1/tars-worker/salik/${path}`,
        remoteAddress: officeIp,
        headers: {
          authorization: `Bearer ${workerKey}`,
          "x-diamond-instance": workerId,
          "idempotency-key": randomUUID(),
        },
        payload: body,
      });
    }

    test("company isolation and alternating hourly scheduling", async (t) => {
      const tick = salikWindow(Date.UTC(2026, 5, 19, 9, 55));
      t.mock.timers.enable({ apis: ["Date"], now: tick });
      try {
        const { company } = slot(tick);
        assert.equal(company, "ELITE");
        bindGrant(uniqueId, "UNIQUE", uniqueAccount);
        assert.equal((await salikPost("begin", { workerId })).statusCode, 403);

        bindGrant(eliteId, "ELITE", eliteAccount);
        const permit = await salikPost("begin", { workerId });
        assert.equal(permit.statusCode, 200);
        assert.equal(permit.json().data.companyId, eliteId);
        assert.equal(permit.json().data.tripRangeDays, 30);
        const busy = await salikPost("begin", { workerId });
        assert.equal(busy.statusCode, 200);
        assert.equal(busy.json().data, null);

        const uniqueHour = salikWindow(tick + 3_600_000);
        t.mock.timers.setTime(uniqueHour);
        bindGrant(eliteId, "ELITE", eliteAccount);
        assert.equal((await salikPost("begin", { workerId })).statusCode, 403);
        bindGrant(uniqueId, "UNIQUE", uniqueAccount);
        const uniquePermit = await salikPost("begin", { workerId });
        assert.equal(uniquePermit.json().data?.companyId, uniqueId);
      } finally {
        t.mock.timers.reset();
      }
    });

    test("finish stores tolls, pending tolls, parking paid/unpaid and dedupes notices", async (t) => {
      const tick = salikWindow(Date.UTC(2026, 5, 19, 11, 55));
      t.mock.timers.enable({ apis: ["Date"], now: tick });
      bindGrant(eliteId, "ELITE", eliteAccount);
      try {
        const begin = await salikPost("begin", { workerId });
        const permit = begin.json().data;
        assert.ok(permit?.id);
        const body = {
          workerId,
          id: permit.id,
          account: eliteAccount,
          balance: 12_345,
          pending: [pendingRow("P1001", 400), pendingRow("P1002", 500)],
          parking: [
            parkingRow("PK-PAID", 2000, 0, 2000),
            parkingRow("PK-DUE", 3550, 3550, 0),
          ],
          violations: [
            {
              ref: "V900",
              plate: "EF 111",
              at: "1 يناير 2026",
              place: "مخالفة",
              amount: 750,
              status: "غير مدفوعة",
            },
          ],
        };
        const finish = await salikPost("finish", body);
        assert.equal(finish.statusCode, 200);
        assert.match(finish.json().data.status, /^(DRY_)?PARTIAL|OK$/);

        const row = await app.prisma.salikAccountRead.findFirst({
          where: { account: { companyId: eliteId, portal: "SALIK" } },
        });
        assert.ok(row);
        const snapshot = row.snapshot as {
          balance?: number;
          feeds?: {
            pending?: { rows: unknown[] };
            parking?: { rows: { ref: string; paid?: number; due?: number }[] };
          };
        };
        assert.equal(snapshot.balance, 12_345);
        assert.equal(snapshot.feeds?.pending?.rows.length, 2);
        assert.equal(snapshot.feeds?.parking?.rows.find((r) => r.ref === "PK-PAID")?.paid, 2000);
        assert.equal(snapshot.feeds?.parking?.rows.find((r) => r.ref === "PK-DUE")?.due, 3550);

        const keysAfterFirst = await app.prisma.salikNoticeKey.count({
          where: { accountId: row.accountId },
        });
        assert.equal(keysAfterFirst, 4);

        const nextHour = salikWindow(tick + 7_200_000);
        t.mock.timers.setTime(nextHour);
        assert.equal(slot(nextHour).company, "ELITE");
        bindGrant(eliteId, "ELITE", eliteAccount);
        const secondBegin = await salikPost("begin", { workerId });
        const secondId = secondBegin.json().data?.id;
        assert.ok(secondId);
        const repeatFinish = await salikPost("finish", {
          ...body,
          id: secondId,
          pending: [pendingRow("P1001", 400), pendingRow("P1003", 600)],
        });
        assert.equal(repeatFinish.statusCode, 200);
        const keysAfterSecond = await app.prisma.salikNoticeKey.count({
          where: { accountId: row.accountId },
        });
        assert.equal(keysAfterSecond, 5);
      } finally {
        t.mock.timers.reset();
      }
    });

    test("session failure clears lease and recovery reclaims stale READING slot", async (t) => {
      const tick = salikWindow(Date.UTC(2026, 5, 19, 13, 55));
      t.mock.timers.enable({ apis: ["Date"], now: tick });
      bindGrant(eliteId, "ELITE", eliteAccount);
      try {
        const first = await salikPost("begin", { workerId });
        const id = first.json().data?.id;
        assert.ok(id);
        const fail = await salikPost("finish", {
          workerId,
          id,
          account: eliteAccount,
          failed: true,
        });
        assert.equal(fail.statusCode, 200);
        assert.match(fail.json().data.status, /FAILED$/);

        const blocked = await salikPost("begin", { workerId });
        assert.equal(blocked.json().data, null);

        const account = await app.prisma.tarsPortalAccount.findFirstOrThrow({
          where: { companyId: eliteId, portal: "SALIK" },
          include: { salikRead: true },
        });
        await app.prisma.salikAccountRead.update({
          where: { accountId: account.id },
          data: {
            status: "READING",
            slot: slot(tick).hour,
            expiresAt: new Date(tick - 60_000),
            runId: randomUUID(),
            worker: workerId,
            grantKey: grantKey(eliteId, eliteAccount),
          },
        });
        await app.prisma.tarsPortalAccount.update({
          where: { id: account.id },
          data: { leaseOwner: null, leaseExpiresAt: null },
        });

        const recovered = await salikPost("begin", { workerId });
        assert.ok(recovered.json().data?.id);
      } finally {
        t.mock.timers.reset();
      }
    });

    test("missed Dubai slot coalesces into one catch-up begin", async (t) => {
      const tick = salikWindow(Date.UTC(2026, 5, 19, 17, 55));
      t.mock.timers.enable({ apis: ["Date"], now: tick });
      bindGrant(eliteId, "ELITE", eliteAccount);
      try {
        const account = await app.prisma.tarsPortalAccount.findFirstOrThrow({
          where: { companyId: eliteId, portal: "SALIK" },
          select: { id: true },
        });
        const behind = slot(tick).hour - 2;
        await app.prisma.salikAccountRead.create({
          data: {
            accountId: account.id,
            slot: behind,
            worker: "stale-worker",
            runId: randomUUID(),
            expiresAt: new Date(tick - 120_000),
            status: "OK",
            grantKey: grantKey(eliteId, eliteAccount),
            snapshot: { feeds: { trips: { checked: new Date().toISOString(), rows: [] } } },
          },
        });
        const begin = await salikPost("begin", { workerId });
        assert.ok(begin.json().data?.id);
        assert.equal(begin.json().data?.catchUp, true);
        const again = await salikPost("begin", { workerId });
        assert.equal(again.json().data, null);
      } finally {
        t.mock.timers.reset();
      }
    });

    test("pending portal deadline inserts 48h notice key once", async (t) => {
      const tick = salikWindow(Date.UTC(2026, 11, 27, 9, 55));
      t.mock.timers.enable({ apis: ["Date"], now: tick });
      bindGrant(eliteId, "ELITE", eliteAccount);
      try {
        const begin = await salikPost("begin", { workerId });
        const permit = begin.json().data;
        assert.ok(permit?.id);
        await salikPost("finish", {
          workerId,
          id: permit.id,
          account: eliteAccount,
          balance: 100,
          pending: [pendingRow("D48", 300)],
        });
        const row = await app.prisma.salikAccountRead.findFirstOrThrow({
          where: { account: { companyId: eliteId, portal: "SALIK" } },
        });
        const keys = await app.prisma.salikNoticeKey.findMany({
          where: { accountId: row.accountId, reference: { startsWith: "deadline:" } },
        });
        assert.equal(keys.length, 1);
        assert.match(keys[0]?.reference ?? "", /^deadline:48h:D48$/);
        const nextEliteHour = salikWindow(tick + 7_200_000);
        t.mock.timers.setTime(nextEliteHour);
        assert.equal(slot(nextEliteHour).company, "ELITE");
        bindGrant(eliteId, "ELITE", eliteAccount);
        const repeatBegin = await salikPost("begin", { workerId });
        const secondId = repeatBegin.json().data?.id;
        assert.ok(secondId);
        await salikPost("finish", {
          workerId,
          id: secondId,
          account: eliteAccount,
          balance: 100,
          pending: [pendingRow("D48", 300)],
        });
        const keysAfter = await app.prisma.salikNoticeKey.count({
          where: { accountId: row.accountId, reference: "deadline:48h:D48" },
        });
        assert.equal(keysAfter, 1);
      } finally {
        t.mock.timers.reset();
      }
    });

    test("pollSalik begin → synthetic read → finish records tolls", async (t) => {
      const tick = salikWindow(Date.UTC(2026, 5, 19, 15, 55));
      t.mock.timers.enable({ apis: ["Date"], now: tick });
      bindGrant(eliteId, "ELITE", eliteAccount);
      const browserObservation = {
        balance: 999,
        pending: [pendingRow("TOLL-1", 300)],
        parking: [parkingRow("PK-1", 1500, 1500, 0)],
      };
      try {
        const begin = await salikPost("begin", { workerId });
        const permit = begin.json().data;
        assert.ok(permit?.id);
        const finish = await salikPost("finish", {
          workerId,
          id: permit.id,
          account: eliteAccount,
          ...browserObservation,
        });
        assert.equal(finish.statusCode, 200);
        const snapshot = await app.prisma.salikAccountRead.findFirst({
          where: { account: { companyId: eliteId, portal: "SALIK" } },
        });
        const body = snapshot?.snapshot as {
          balance?: number;
          feeds?: { pending?: { rows: unknown[] } };
        };
        assert.equal(body?.feeds?.pending?.rows.length, 1);
        assert.equal(body?.balance, 999);
      } finally {
        t.mock.timers.reset();
      }
    });
  });
}