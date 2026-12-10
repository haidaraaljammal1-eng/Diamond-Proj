import { describe, test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { mkdtempSync } from "node:fs";
import os from "node:os";

const RUN =
  process.env.RUN_INTEGRATION === "true" && Boolean(process.env.TEST_DATABASE_URL);

if (!RUN) {
  test("tars evidence auth skipped", { skip: true });
} else {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;
  process.env.FILE_STORAGE_DIR = mkdtempSync(path.join(os.tmpdir(), "tars-evidence-auth-"));

  describe("tars portal evidence authorization", () => {
    let app: Awaited<ReturnType<typeof import("src/app").buildApp>>;
    let staffToken = "";
    let readOnlyToken = "";
    const evidenceKey = "fixture-evidence-key";
    const run = Date.now().toString(36);

    before(async () => {
      const evidenceDir = path.join(process.env.FILE_STORAGE_DIR!, "tars-evidence", evidenceKey);
      mkdirSync(evidenceDir, { recursive: true });
      writeFileSync(path.join(evidenceDir, "page.html"), "<html>masked</html>");

      const { buildApp } = await import("src/app");
      app = await buildApp({ disableScheduler: true });
      const { hashPassword } = await import("src/lib/security/password");
      const { normalizeEmail } = await import("src/lib/security/normalize");

      const manageRole = await app.prisma.role.create({
        data: { key: `tars_manage_${run}`, name: "tars manage" },
      });
      const readRole = await app.prisma.role.create({
        data: { key: `contracts_read_${run}`, name: "contracts read" },
      });
      for (const [key, roleId] of [
        ["tars.manage", manageRole.id],
        ["contracts.read", readRole.id],
      ] as const) {
        const perm = await app.prisma.permission.upsert({
          where: { key },
          update: {},
          create: { key, category: key.split(".")[0], description: key },
        });
        await app.prisma.rolePermission.create({
          data: { roleId, permissionId: perm.id },
        });
      }

      const manageUser = await app.prisma.user.create({
        data: {
          email: normalizeEmail(`tars-mgr-${run}@example.test`),
          name: "tars mgr",
          status: "ACTIVE",
          passwordHash: await hashPassword("pass-12345"),
        },
      });
      const readUser = await app.prisma.user.create({
        data: {
          email: normalizeEmail(`tars-read-${run}@example.test`),
          name: "read only",
          status: "ACTIVE",
          passwordHash: await hashPassword("pass-12345"),
        },
      });
      await app.prisma.userRole.createMany({
        data: [
          { userId: manageUser.id, roleId: manageRole.id },
          { userId: readUser.id, roleId: readRole.id },
        ],
      });

      const login = async (email: string) => {
        const res = await app.inject({
          method: "POST",
          url: "/auth/login",
          payload: { email, password: "pass-12345" },
        });
        assert.equal(res.statusCode, 200, res.body);
        return res.json().data.accessToken as string;
      };
      staffToken = await login(`tars-mgr-${run}@example.test`);
      readOnlyToken = await login(`tars-read-${run}@example.test`);
    });

    after(async () => {
      await app.close();
    });

    test("requires tars.manage; read-only staff cannot fetch evidence", async () => {
      const denied = await app.inject({
        method: "GET",
        url: `/integrations/tars/evidence/${evidenceKey}`,
        headers: { authorization: `Bearer ${readOnlyToken}` },
      });
      assert.equal(denied.statusCode, 403, denied.body);

      const allowed = await app.inject({
        method: "GET",
        url: `/integrations/tars/evidence/${evidenceKey}`,
        headers: { authorization: `Bearer ${staffToken}` },
      });
      assert.equal(allowed.statusCode, 200, allowed.body);
      assert.match(allowed.body, /masked/);
    });
  });
}