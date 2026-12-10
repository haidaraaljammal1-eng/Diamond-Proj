import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "@prisma/client";
import { companyId as testCompanyId } from "tests/helpers/operating-company";
import {
  CONTRACTS_INTEGRATION_ALL_PERMS,
  permissionCategory,
} from "tests/helpers/contracts-integration-rbac";

const RUN =
  process.env.RUN_INTEGRATION === "true" && Boolean(process.env.TEST_DATABASE_URL);

if (!RUN) {
  test("rental link reissue skipped (RUN_INTEGRATION + TEST_DATABASE_URL)", { skip: true });
} else {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;

  describe("rental link reissue outbox dedupe", { concurrency: false }, () => {
    let app: FastifyInstance;
    let prisma: PrismaClient;
    const run = `RLR${Date.now().toString(36).toUpperCase()}`;
    let token = "";
    let contractId = "";

    before(async () => {
      const { buildApp } = await import("src/app");
      app = await buildApp();
      prisma = app.prisma;
      const { hashPassword } = await import("src/lib/security/password");
      const { normalizeEmail } = await import("src/lib/security/normalize");
      const email = normalizeEmail(`rlr-${run}@example.test`);
      const role = await prisma.role.create({
        data: { key: `rlr_${run}`, name: "rlr admin" },
      });
      for (const key of CONTRACTS_INTEGRATION_ALL_PERMS) {
        const perm = await prisma.permission.upsert({
          where: { key },
          update: {},
          create: { key, category: permissionCategory(key), description: key },
        });
        await prisma.rolePermission.create({
          data: { roleId: role.id, permissionId: perm.id },
        });
      }
      const user = await prisma.user.create({
        data: {
          email,
          name: "rlr",
          status: "ACTIVE",
          passwordHash: await hashPassword("rlr-pass-12345"),
        },
      });
      await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });
      const login = await app.inject({
        method: "POST",
        url: "/auth/login",
        payload: { email, password: "rlr-pass-12345" },
      });
      token = (login.json() as { data: { accessToken: string } }).data.accessToken;

      const vehicle = await prisma.vehicle.create({
        data: {
          companyId: await testCompanyId(prisma),
          vehicleName: `RLR-V-${run}`,
          plateNumber: `R${run}`.slice(0, 20),
          dailyRate: 300,
          operationalStatus: "AVAILABLE",
        },
      });
      const offer = await app.inject({
        method: "POST",
        url: "/contracts/offers",
        headers: { authorization: `Bearer ${token}` },
        payload: {
          vehicleId: vehicle.id,
          priceType: "DAILY",
          rentalDays: 2,
          agreedAmount: 600,
          collectionMode: "ELECTRONIC",
        },
      });
      contractId = (offer.json() as { data: { id: string } }).data.id;
    });

    after(async () => {
      await app.close();
    });

    test("three issues: 200, distinct tokens, one active link, one outbox row", async () => {
      const tokens: string[] = [];
      for (let i = 0; i < 3; i += 1) {
        const res = await app.inject({
          method: "POST",
          url: `/contracts/${contractId}/rental-link`,
          headers: { authorization: `Bearer ${token}` },
        });
        assert.equal(res.statusCode, 200);
        const body = res.json() as { data: { link: { token: string } } };
        tokens.push(body.data.link.token);
      }
      assert.equal(new Set(tokens).size, 3);

      const links = await prisma.contractLink.findMany({
        where: { contractId, type: "RENTAL" },
        orderBy: { createdAt: "asc" },
      });
      assert.equal(links.length, 3);
      const active = links.filter((l) => l.revokedAt === null);
      assert.equal(active.length, 1);
      assert.equal(active[0]!.id, links[links.length - 1]!.id);

      const outbox = await prisma.domainOutboxEvent.count({
        where: { eventType: "contract.rental_link_issued", aggregateId: contractId },
      });
      assert.equal(outbox, 1);
    });
  });
}