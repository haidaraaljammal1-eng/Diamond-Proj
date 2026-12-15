import { fixtureDocuments } from "tests/fixtures/uae-documents";
import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "@prisma/client";
import { companyId as resolveCompanyId } from "tests/helpers/operating-company";
import { startFakeTarsPortal } from "tests/fixtures/fake-tars-portal/server";
import { createWorkerRunner } from "src/tars-worker/runner";
import { createWorkerId } from "src/tars-worker/worker-id";
import { createDbWorkerTransport } from "src/tars-worker/transport/db.transport";
import { shutdownBrowserContexts } from "src/tars-worker/browser/context-manager";
import {
  refreshPortalActiveCache,
  resetPortalActiveCacheForTests,
} from "src/modules/integrations/tars-portal/portal-active.cache";
import { readCreateRentalJobPayload } from "src/modules/integrations/tars/tars-create-rental.payload";
import { seedFreshPortalEgress } from "tests/helpers/portal-egress-seed";

const RUN = process.env.RUN_INTEGRATION === "true" && Boolean(process.env.TEST_DATABASE_URL);

if (!RUN) {
  test("tars car-out create rental skipped (RUN_INTEGRATION + TEST_DATABASE_URL)", {
    skip: true,
  });
} else {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;
  process.env.SCHEDULER_ENABLED = "false";
  process.env.TARS_PORTAL_ENABLED = "true";
  process.env.TARS_PORTAL_DRY_RUN_DEFAULT = "false";
  process.env.TARS_PORTAL_SELECTORS_FILE = path.join(
    __dirname,
    "../fixtures/fake-tars-portal/selectors.json",
  );
  process.env.FILE_STORAGE_DIR = mkdtempSync(path.join(os.tmpdir(), "tars-carout-evidence-"));

  const PERMS = [
    "vehicles.read",
    "vehicles.manage",
    "contracts.read",
    "contracts.manage",
    "contracts.car_out",
    "contracts.activate",
    "tars.operate",
    "tars.manage",
  ];
  const CAR_OUT_ANGLES = ["FRONT", "REAR", "LEFT", "RIGHT"] as const;

  describe("car-out enqueues exactly one CREATE_RENTAL job", { concurrency: false }, () => {
    let app: FastifyInstance;
    let prisma: PrismaClient;
    let fake: Awaited<ReturnType<typeof startFakeTarsPortal>>;
    let companyIdNum = 0;
    let adminUserId = 0;
    let token = "";
    const run = Date.now().toString(36).toUpperCase();
    const admin = { email: `tco-admin-${run}@example.test`, password: "tco-admin-pass-123" };
    const workerId = `${createWorkerId()}-carout`;

    const auth = () => ({ authorization: `Bearer ${token}` });
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lV8AAAAASUVORK5CYII=",
      "base64",
    );
    function multipart(bytes: Buffer) {
      const boundary = `tco-${run}`;
      return {
        headers: { ...auth(), "content-type": `multipart/form-data; boundary=${boundary}` },
        payload: Buffer.concat([
          Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="e.png"\r\nContent-Type: image/png\r\n\r\n`,
          ),
          bytes,
          Buffer.from(`\r\n--${boundary}--\r\n`),
        ]),
      };
    }

    before(async () => {
      fake = await startFakeTarsPortal();
      process.env.TARS_UNIQUE_BASE_URL = fake.baseUrl;
      const { buildApp } = await import("src/app");
      app = await buildApp();
      prisma = app.prisma;

      companyIdNum = await resolveCompanyId(prisma, "UNIQUE");
      const accounts = (
        await import("src/modules/integrations/tars-portal/portal-account.service")
      ).createPortalAccountService(prisma);
      await accounts.upsertAccount(companyIdNum, "TARS", { enabled: true, dryRun: false });
      await seedFreshPortalEgress(prisma, companyIdNum, "TARS", workerId);
      await accounts.saveSession(companyIdNum, "TARS", JSON.stringify({ cookies: [], origins: [] }));
      resetPortalActiveCacheForTests();
      await refreshPortalActiveCache(prisma);

      const { hashPassword } = await import("src/lib/security/password");
      const { normalizeEmail } = await import("src/lib/security/normalize");
      const email = normalizeEmail(admin.email);
      const role = await prisma.role.upsert({
        where: { key: `tco_admin_${run}` },
        update: {},
        create: { key: `tco_admin_${run}`, name: "tco admin" },
      });
      for (const key of PERMS) {
        const perm = await prisma.permission.upsert({
          where: { key },
          update: {},
          create: { key, category: key.split(".")[0], description: key },
        });
        await prisma.rolePermission.upsert({
          where: { roleId_permissionId: { roleId: role.id, permissionId: perm.id } },
          update: {},
          create: { roleId: role.id, permissionId: perm.id },
        });
      }
      const user = await prisma.user.upsert({
        where: { email },
        update: { status: "ACTIVE", tarsEmployeeName: "Omar Staff" },
        create: {
          email,
          name: "tco admin",
          status: "ACTIVE",
          passwordHash: await hashPassword(admin.password),
          tarsEmployeeName: "Omar Staff",
        },
      });
      adminUserId = user.id;
      process.env.TARS_OPERATOR_COMPANIES = JSON.stringify({ [user.id]: [companyIdNum] });
      await prisma.userRole.upsert({
        where: { userId_roleId: { userId: user.id, roleId: role.id } },
        update: {},
        create: { userId: user.id, roleId: role.id },
      });
      const login = await app.inject({
        method: "POST",
        url: "/auth/login",
        payload: { email: admin.email, password: admin.password },
      });
      assert.equal(login.statusCode, 200, login.body);
      token = login.json().data.accessToken as string;
    });

    after(async () => {
      await shutdownBrowserContexts();
      await fake.close();
      resetPortalActiveCacheForTests();
      delete process.env.TARS_UNIQUE_BASE_URL;
      process.env.TARS_PORTAL_ENABLED = "false";
      await app.close();
    });

    async function waitForJob(contractId: string, timeoutMs = 10_000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const job = await prisma.tarsPortalJob.findFirst({
          where: { contractId, kind: "CREATE_RENTAL" },
        });
        if (job) return job;
        await new Promise((r) => setTimeout(r, 100));
      }
      return null;
    }

    test("contract -> Car-Out -> one CREATE_RENTAL job -> worker receipt/DID", async () => {
      const vehicleRes = await app.inject({
        method: "POST",
        url: "/vehicles",
        headers: auth(),
        payload: {
          companyId: companyIdNum,
          vehicleName: `TCO-${run}`,
          plateNumber: "TCO 55211",
          dailyRate: 350,
        },
      });
      assert.equal(vehicleRes.statusCode, 201, vehicleRes.body);
      const vehicleId = vehicleRes.json().data.id as number;

      const customer = await prisma.customer.create({
        data: {
          name: `TCO Renter ${run}`,
          mobile: "+971500000001",
          nationality: "IN",
          address: "12 Marina Walk",
        },
      });

      const offer = await app.inject({
        method: "POST",
        url: "/contracts/offers",
        headers: auth(),
        payload: {
          vehicleId,
          priceType: "DAILY",
          rentalDays: 2,
          agreedAmount: 700,
          collectionMode: "ELECTRONIC",
        },
      });
      assert.equal(offer.statusCode, 201, offer.body);
      const contractId = offer.json().data.id as string;
      await prisma.contract.update({
        where: { id: contractId },
        data: { status: "PAID", customerId: customer.id },
      });
      await prisma.contractPayment.create({
        data: {
          contractId,
          purpose: "RENTAL",
          targetId: contractId,
          amount: 700,
          method: "CARD",
          provider: "stripe",
          status: "CONFIRMED",
          confirmedAt: new Date(),
        },
      });

      // OCR extraction rows: the payload's primary source for identity fields.
      const attachment = await prisma.attachment.create({
        data: {
          originalName: `tco-${run}.png`,
          storageKey: `tco-${run}.png`,
          mimeType: "image/png",
          size: 8,
        },
      });
      const passportDoc = await prisma.contractDocument.create({
        data: { contractId, type: "PASSPORT", attachmentId: attachment.id },
      });
      await prisma.passportExtraction.create({
        data: {
          contractId,
          documentId: passportDoc.id,
          attachmentId: attachment.id,
          status: "READY",
          firstName: "Aisha",
          lastName: "Khan",
          sex: "F",
          dateOfBirth: new Date("1998-04-12T12:00:00.000Z"),
          nationality: "IN",
          passportNumber: "P7654321",
          passportIssueDate: new Date("2020-01-01T12:00:00.000Z"),
          passportExpiryDate: new Date("2030-01-01T12:00:00.000Z"),
          issuingCountry: "IN",
        },
      });
      const licenseDoc = await prisma.contractDocument.create({
        data: { contractId, type: "DRIVING_LICENSE", attachmentId: attachment.id },
      });
      await prisma.drivingLicenseExtraction.create({
        data: {
          contractId,
          documentId: licenseDoc.id,
          attachmentId: attachment.id,
          status: "READY",
          licenseNumber: "DL-TCO-1",
          issueDate: new Date("2019-05-01T12:00:00.000Z"),
          expiryDate: new Date("2029-05-01T12:00:00.000Z"),
          placeOfIssue: "Mumbai",
        },
      });

      await prisma.officialContractReviewDraft.create({ data: { contractId, plateCode: "A" } });
      await fixtureDocuments(app, companyIdNum, contractId);
      // Sign/pay must NOT have triggered anything TARS-related.
      assert.equal(
        await prisma.tarsPortalJob.count({ where: { contractId, kind: "CREATE_RENTAL" } }),
        0,
      );

      // Stage and complete Car-Out.
      const patch = await app.inject({
        method: "PATCH",
        url: `/contracts/${contractId}/car-out`,
        headers: auth(),
        payload: { mileageOut: 12345, fuelOut: "3/4" },
      });
      assert.equal(patch.statusCode, 200, patch.body);
      for (const angle of CAR_OUT_ANGLES) {
        const uploaded = await app.inject({
          method: "POST",
          url: `/contracts/${contractId}/car-out/photos?angle=${angle}`,
          ...multipart(png),
        });
        assert.equal(uploaded.statusCode, 200, `${angle}: ${uploaded.body}`);
      }
      const sig = await app.inject({
        method: "POST",
        url: `/contracts/${contractId}/car-out/signature`,
        ...multipart(png),
      });
      assert.equal(sig.statusCode, 200, sig.body);

      const done = await app.inject({
        method: "POST",
        url: `/contracts/${contractId}/car-out/complete`,
        headers: auth(),
      });
      assert.equal(done.statusCode, 200, done.body);
      assert.equal(done.json().data.status, "ACTIVE");

      // Exactly one CREATE_RENTAL job, typed payload hydrated at Car-Out time.
      const job = await waitForJob(contractId);
      assert.ok(job, "CREATE_RENTAL job was not enqueued after Car-Out");
      assert.equal(
        await prisma.tarsPortalJob.count({ where: { contractId, kind: "CREATE_RENTAL" } }),
        1,
      );

      const payload = readCreateRentalJobPayload(job.payload);
      assert.ok(payload, "job payload is not the typed create-rental payload");
      assert.equal(payload.missing.length, 0, `missing: ${payload.missing.join(",")}`);
      assert.equal(payload.customer.firstName, "Aisha");
      assert.equal(payload.customer.lastName, "Khan");
      assert.equal(payload.customer.gender, "FEMALE");
      assert.equal(payload.customer.dateOfBirth, "1998-04-12");
      assert.equal(payload.customer.category, "TOURIST");
      assert.equal(payload.customer.passportNumber, "P7654321");
      assert.equal(payload.customer.licenseNumber, "DL-TCO-1");
      assert.equal(payload.customer.mobile, customer.mobile);
      assert.equal(payload.vehicle.plateNumber, "TCO 55211");
      assert.equal(payload.fuelOutEighths, 6); // 3/4 on the x/8 slider
      assert.equal(payload.mileageOut, 12345);
      assert.equal(payload.employeeTarsName, "Omar Staff");
      assert.equal(payload.contractPdf.contractNumber, payload.contract.contractNumber);

      const contract = await prisma.contract.findUniqueOrThrow({ where: { id: contractId } });
      assert.ok(contract.activatedAt);
      assert.equal(payload.agreement.startAt, contract.activatedAt!.toISOString());

      // Re-completing Car-Out (idempotent replay) enqueues no second job.
      const replay = await app.inject({
        method: "POST",
        url: `/contracts/${contractId}/car-out/complete`,
        headers: auth(),
      });
      assert.equal(replay.statusCode, 200, replay.body);
      await new Promise((r) => setTimeout(r, 500));
      assert.equal(
        await prisma.tarsPortalJob.count({ where: { contractId, kind: "CREATE_RENTAL" } }),
        1,
      );

      // Simulate an employee mapping removed after handover. Fix it through
      // the protected route and verify that the very same job resumes once.
      await prisma.user.update({ where: { id: adminUserId }, data: { tarsEmployeeName: null } });
      await prisma.tarsPortalJob.update({
        where: { id: job.id },
        data: {
          status: "WAITING_INPUT",
          stage: "MISSING_INPUT",
          result: { missing: ["employeeTarsName"] },
        },
      });
      const resume = () =>
        app.inject({
          method: "POST",
          url: "/contracts/" + contractId + "/tars/operations/CREATE_RENTAL/retry",
          headers: { ...auth(), "idempotency-key": crypto.randomUUID() },
          payload: { jobId: job.id, employeeName: "Omar Staff" },
        });
      process.env.TARS_OPERATOR_COMPANIES = JSON.stringify({ [adminUserId]: [companyIdNum + 100] });
      assert.equal((await resume()).statusCode, 403);
      process.env.TARS_OPERATOR_COMPANIES = JSON.stringify({ [adminUserId]: [companyIdNum] });
      const resumed = await resume();
      assert.equal(resumed.statusCode, 200, resumed.body);
      assert.equal(resumed.json().data.portalJobId, job.id);
      assert.equal((await resume()).statusCode, 409);
      assert.equal(
        (await prisma.user.findUniqueOrThrow({ where: { id: adminUserId } })).tarsEmployeeName,
        "Omar Staff",
      );
      // The worker runs the single-wizard flow against the fake portal.
      const runner = createWorkerRunner({
        transport: createDbWorkerTransport(app),
        workerId,
        prisma: app.prisma,
        app,
        notify: app.notify,
      });
      assert.equal(await runner.runOnce(), true);

      const finished = await prisma.tarsPortalJob.findUniqueOrThrow({ where: { id: job.id } });
      assert.equal(finished.status, "SUCCEEDED", finished.errorCode ?? finished.status);
      const result = finished.result as {
        externalRentalDid?: string;
        externalReference?: string;
      };
      assert.ok(result.externalRentalDid?.startsWith("did-fake-"));
      assert.equal(result.externalReference, `receipt-${result.externalRentalDid}`);
    });
  });
}
