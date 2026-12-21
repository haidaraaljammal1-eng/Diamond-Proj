import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "@prisma/client";
import {
  createFakeVisionAIProvider,
  fakeLicenseOcrResult,
} from "../helpers/fake-vision-ai-provider";
import { setDrivingLicenseDocumentAnalysisForTests } from "src/modules/contracts/ocr/driving-license-ocr.adapter";
import { createFakePassportNumberApi } from "../helpers/fake-passport-number-api";
import { companyId as testCompanyId } from "tests/helpers/operating-company";

function isIdentityAmbiguous(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "context" in error &&
    (error as { context?: { reason?: string } }).context?.reason === "CUSTOMER_IDENTITY_AMBIGUOUS"
  );
}

const RUN =
  process.env.RUN_INTEGRATION === "true" && Boolean(process.env.TEST_DATABASE_URL);

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

function multipart(filename: string, mime: string, data: Buffer) {
  const boundary = "----cid";
  const payload = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`,
    ),
    data,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { payload, headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}

if (!RUN) {
  test(
    "customer identity resolution integration skipped (set RUN_INTEGRATION=true and TEST_DATABASE_URL)",
    { skip: true },
  );
} else {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;

  describe("customer identity resolution", { concurrency: false }, () => {
    let app: FastifyInstance;
    let prisma: PrismaClient;
    const run = Date.now().toString(36).toUpperCase();
    const admin = { email: `cid-admin-${run}@example.test`, password: "cid-admin-pass-123" };
    let token = "";

    const auth = () => ({ authorization: `Bearer ${token}` });
    const ocr = createFakeVisionAIProvider();

    async function fakeOcr(input: { licenseNumber?: string; expiryDate?: string }) {
      ocr.setLicense(input);
      setDrivingLicenseDocumentAnalysisForTests(async () => fakeLicenseOcrResult(input));
      const { setVisionAIProviderForTests } = await import(
        "src/modules/vision-ai/vision-ai-provider.factory"
      );
      setVisionAIProviderForTests(ocr.provider);
    }

    async function seedIdentity(rentalToken: string, licenseNumber: string) {
      const { normalizeIdentifier } = await import("src/lib/security/normalize");
      await fakeOcr({ licenseNumber, expiryDate: "2031-06-01" });
      const passportApi = createFakePassportNumberApi();
      passportApi.setPassport({
        passportNumber: normalizeIdentifier(`pp-${licenseNumber}-${rentalToken.slice(0, 8)}`),
      });
      await passportApi.install();
      const dl = multipart("dl.png", "image/png", PNG);
      const pp = multipart("pp.png", "image/png", PNG);
      assert.equal(
        (
          await app.inject({
            method: "POST",
            url: `/contracts/rental/${rentalToken}/driving-license`,
            headers: dl.headers,
            payload: dl.payload,
          })
        ).statusCode,
        200,
      );
      const passportRes = await app.inject({
        method: "POST",
        url: `/contracts/rental/${rentalToken}/passport`,
        headers: pp.headers,
        payload: pp.payload,
      });
      await passportApi.clear();
      assert.equal(passportRes.statusCode, 200, passportRes.body);
    }

    async function offerToken() {
      const plate = `C${run}${Math.random().toString(36).slice(2, 6)}`.slice(0, 12);
      const vehicle = await app.inject({
        method: "POST",
        url: "/vehicles",
        headers: auth(),
        payload: {
          companyId: await testCompanyId(prisma),
          vehicleName: `CID-${plate}`,
          plateNumber: plate,
          dailyRate: 400,
          color: "White",
          modelYear: 2024,
        },
      });
      assert.equal(vehicle.statusCode, 201);
      const offer = await app.inject({
        method: "POST",
        url: "/contracts/offers",
        headers: auth(),
        payload: { vehicleId: vehicle.json().data.id, priceType: "DAILY", rentalDays: 4, agreedAmount: 1600 , collectionMode: "ELECTRONIC"},
      });
      assert.equal(offer.statusCode, 201);
      const contractId = offer.json().data.id as string;
      const link = await app.inject({
        method: "POST",
        url: `/contracts/${contractId}/rental-link`,
        headers: auth(),
      });
      return {
        contractId,
        contractNumber: offer.json().data.contractNumber as string,
        token: link.json().data.link.token as string,
      };
    }

    async function postFormOnly(
      rentalToken: string,
      input: { name: string; mobile: string; identityNumber: string },
    ) {
      return app.inject({
        method: "POST",
        url: `/contracts/rental/${rentalToken}/form`,
        payload: {
          name: input.name,
          mobile: input.mobile,
          nationality: "AE",
          identityNumber: input.identityNumber,
        },
      });
    }

    async function submitForm(
      rentalToken: string,
      input: { name: string; mobile: string; identityNumber: string; license?: string },
    ) {
      if (input.license) await seedIdentity(rentalToken, input.license);
      else await seedIdentity(rentalToken, `DL-${rentalToken.slice(0, 8)}`);
      const res = await app.inject({
        method: "POST",
        url: `/contracts/rental/${rentalToken}/form`,
        payload: {
          name: input.name,
          mobile: input.mobile,
          nationality: "AE",
          identityNumber: input.identityNumber,
        },
      });
      return res;
    }

    async function accept(rentalToken: string) {
      return app.inject({
        method: "POST",
        url: `/contracts/rental/${rentalToken}/accept`,
        payload: {},
      });
    }

    before(async () => {
      if (!process.env.TEST_DATABASE_URL || !/haidara_test(?:\?|$)/.test(process.env.TEST_DATABASE_URL)) {
        throw new Error("customer identity integration requires TEST_DATABASE_URL=haidara_test");
      }
      process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
      const { buildApp } = await import("src/app");
      const { hashPassword } = await import("src/lib/security/password");
      const { normalizeEmail } = await import("src/lib/security/normalize");
      app = await buildApp();
      prisma = app.prisma;
      const email = normalizeEmail(admin.email);
      const role = await prisma.role.upsert({
        where: { key: `cid_admin_${run}` },
        update: {},
        create: { key: `cid_admin_${run}`, name: "cid admin" },
      });
      for (const key of ["vehicles.read", "vehicles.manage", "contracts.read", "contracts.manage"]) {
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
      const user = await prisma.user.upsert({
        where: { email },
        update: { status: "ACTIVE", passwordHash: await hashPassword(admin.password) },
        create: {
          email,
          name: "cid admin",
          status: "ACTIVE",
          passwordHash: await hashPassword(admin.password),
        },
      });
      await prisma.userRole.upsert({
        where: { userId_roleId: { userId: user.id, roleId: role.id } },
        update: {},
        create: { userId: user.id, roleId: role.id },
      });
      const login = await app.inject({ method: "POST", url: "/auth/login", payload: admin });
      token = login.json().data.accessToken;
    });

    after(async () => {
      setDrivingLicenseDocumentAnalysisForTests(undefined);
      const { setVisionAIProviderForTests } = await import(
        "src/modules/vision-ai/vision-ai-provider.factory"
      );
      setVisionAIProviderForTests(undefined);
      if (app) await app.close();
    });

    test("reuses existing customer for same strong identity with different license", async () => {
      const mobile = `+9715009${run.slice(-5)}1`;
      const identity = `784-cid-${run}`;
      const a = await offerToken();
      const b = await offerToken();
      const formA = await submitForm(a.token, {
        name: "CID A",
        mobile,
        identityNumber: identity,
        license: `DL-A-${run}`,
      });
      assert.equal(formA.statusCode, 200, formA.body);
      const customerA = (await prisma.contract.findUnique({ where: { id: a.contractId } }))?.customerId;
      assert.ok(customerA);

      const formB = await submitForm(b.token, {
        name: "CID B",
        mobile,
        identityNumber: identity,
        license: `DL-B-${run}`,
      });
      assert.equal(formB.statusCode, 200, formB.body);
      const customerB = (await prisma.contract.findUnique({ where: { id: b.contractId } }))?.customerId;
      assert.equal(customerB, customerA);

      const count = await prisma.customer.count({
        where: { identityNumber: identity.toLowerCase(), isActive: true },
      });
      assert.equal(count, 1);
    });

    test("creates a new customer when no strong identity matches", async () => {
      const mobile = `+9715009${run.slice(-5)}2`;
      const identity = `784-new-${run}`;
      const ctx = await offerToken();
      const form = await submitForm(ctx.token, {
        name: "New Only",
        mobile,
        identityNumber: identity,
        license: `DL-NEW-${run}`,
      });
      assert.equal(form.statusCode, 200, form.body);
      const customerId = (await prisma.contract.findUnique({ where: { id: ctx.contractId } }))?.customerId;
      assert.ok(customerId);
      const row = await prisma.customer.findUnique({ where: { id: customerId } });
      assert.equal(row?.identityNumber, identity.toLowerCase());
    });

    test("does not merge on phone alone", async () => {
      const mobile = `+9715009${run.slice(-5)}3`;
      const ctxA = await offerToken();
      const ctxB = await offerToken();
      const formA = await submitForm(ctxA.token, {
        name: "Phone A",
        mobile,
        identityNumber: `784-phone-a-${run}`,
        license: `DL-PA-${run}`,
      });
      assert.equal(formA.statusCode, 200);
      const formB = await submitForm(ctxB.token, {
        name: "Phone B",
        mobile,
        identityNumber: `784-phone-b-${run}`,
        license: `DL-PB-${run}`,
      });
      assert.equal(formB.statusCode, 200);
      const customerA = (await prisma.contract.findUnique({ where: { id: ctxA.contractId } }))?.customerId;
      const customerB = (await prisma.contract.findUnique({ where: { id: ctxB.contractId } }))?.customerId;
      assert.notEqual(customerA, customerB);
    });

    test("public form submit rejects when passport and licence match different customers", async () => {
      const { normalizeIdentifier } = await import("src/lib/security/normalize");
      const passport = normalizeIdentifier(`pp-split-${run}`);
      const license = normalizeIdentifier(`dl-split-${run}`);
      await prisma.customer.create({
        data: {
          name: "Passport holder",
          mobile: `+9715009${run.slice(-5)}8`,
          passportNumber: passport,
          drivingLicenseNumber: normalizeIdentifier(`dl-other-${run}`),
          drivingLicenseExpiry: new Date("2031-06-01"),
        },
      });
      await prisma.customer.create({
        data: {
          name: "Licence holder",
          mobile: `+9715009${run.slice(-5)}9`,
          passportNumber: normalizeIdentifier(`pp-other-${run}`),
          drivingLicenseNumber: license,
          drivingLicenseExpiry: new Date("2031-06-01"),
        },
      });
      const customersBefore = await prisma.customer.count();

      const passportApi = createFakePassportNumberApi();
      passportApi.setPassport({ passportNumber: passport });
      await passportApi.install();
      await fakeOcr({ licenseNumber: license, expiryDate: "2031-06-01" });
      const ctx = await offerToken();
      const dl = multipart("dl.png", "image/png", PNG);
      const pp = multipart("pp.png", "image/png", PNG);
      assert.equal(
        (
          await app.inject({
            method: "POST",
            url: `/contracts/rental/${ctx.token}/driving-license`,
            headers: dl.headers,
            payload: dl.payload,
          })
        ).statusCode,
        200,
      );
      assert.equal(
        (
          await app.inject({
            method: "POST",
            url: `/contracts/rental/${ctx.token}/passport`,
            headers: pp.headers,
            payload: pp.payload,
          })
        ).statusCode,
        200,
      );
      await passportApi.clear();

      const rentalCtx = await app.inject({ method: "GET", url: `/contracts/rental/${ctx.token}` });
      const body = rentalCtx.json().data;
      const form = await app.inject({
        method: "POST",
        url: `/contracts/rental/${ctx.token}/form`,
        payload: {
          name: "Haidara osama Aljammal",
          mobile: "+971504554555",
          nationality: "Philippines",
          passportNumber: passport,
          passportIssueDate: "2022-01-01",
          passportExpiryDate: "2032-01-01",
          passportIssuingCountry: "PH",
          drivingLicenseNumber: license,
          drivingLicenseExpiryDate: "2028-01-30",
          licenseDocumentId: body.licenseVerification.activeDocumentId,
          passportDocumentId: body.identity.passport.activeDocumentId,
        },
      });
      assert.notEqual(form.statusCode, 200, form.body);
      assert.equal(form.json().error.context.reason, "CUSTOMER_IDENTITY_AMBIGUOUS");
      const contract = await prisma.contract.findUnique({ where: { id: ctx.contractId } });
      assert.equal(contract?.customerId, null);
      assert.equal(await prisma.customer.count(), customersBefore);
    });

    test("fails closed on conflicting strong identifiers", async () => {
      const { normalizeIdentifier } = await import("src/lib/security/normalize");
      const { withTransaction } = await import("src/lib/db/transaction");
      const { resolveCustomerIdFromIdentity } = await import(
        "src/modules/contracts/contract-customer-materialization"
      );
      const identityA = normalizeIdentifier(`784-conf-a-${run}`);
      const licenseB = normalizeIdentifier(`dl-conf-b-${run}`);
      await prisma.customer.create({
        data: {
          name: "Conflict A",
          mobile: `+9715009${run.slice(-5)}4`,
          identityNumber: identityA,
          drivingLicenseNumber: normalizeIdentifier(`dl-conf-a-${run}`),
          drivingLicenseExpiry: new Date("2031-06-01"),
        },
      });
      await prisma.customer.create({
        data: {
          name: "Conflict B",
          mobile: `+9715009${run.slice(-5)}5`,
          drivingLicenseNumber: licenseB,
          drivingLicenseExpiry: new Date("2031-06-01"),
        },
      });

      await assert.rejects(
        () =>
          withTransaction(prisma, (tx) =>
            resolveCustomerIdFromIdentity(tx, {
              name: "Conflict Attempt",
              mobile: `+9715009${run.slice(-5)}6`,
              email: null,
              nationality: "AE",
              identityNumber: identityA,
              passportNumber: null,
              drivingLicenseNumber: licenseB,
              drivingLicenseExpiry: new Date("2031-06-01"),
              address: null,
              dateOfBirth: null,
              drivingLicenseIssueDate: null,
              drivingLicensePlaceOfIssue: null,
            }),
          ),
        isIdentityAmbiguous,
      );
    });

    test("public A/B signing binds the same customer", async () => {
      const mobile = `+9715009${run.slice(-5)}7`;
      const identity = `784-ab-${run}`;
      const a = await offerToken();
      const b = await offerToken();
      assert.equal(
        (await submitForm(a.token, { name: "AB A", mobile, identityNumber: identity, license: `DL-AB-A-${run}` }))
          .statusCode,
        200,
      );
      assert.equal((await accept(a.token)).statusCode, 200);
      const contractA = await prisma.contract.findUnique({ where: { id: a.contractId } });
      assert.equal(
        (await submitForm(b.token, { name: "AB B", mobile, identityNumber: identity, license: `DL-AB-B-${run}` }))
          .statusCode,
        200,
      );
      assert.equal((await accept(b.token)).statusCode, 200);
      const contractB = await prisma.contract.findUnique({ where: { id: b.contractId } });
      assert.equal(contractB?.customerId, contractA?.customerId);
    });

    async function concurrentSameIdentityFormSubmits(count: number, mobileSuffix: string, identitySuffix: string) {
      const mobile = `+9715009${run.slice(-5)}${mobileSuffix}`;
      const identity = `784-conc-${identitySuffix}-${run}`;
      const tokens: Awaited<ReturnType<typeof offerToken>>[] = [];
      for (let i = 0; i < count; i += 1) {
        tokens.push(await offerToken());
      }
      for (const t of tokens) {
        await seedIdentity(t.token, `DL-CONC-${t.token.slice(0, 6)}`);
      }
      const results = await Promise.all(
        tokens.map((t) =>
          postFormOnly(t.token, { name: "Concurrent", mobile, identityNumber: identity }),
        ),
      );
      for (const res of results) assert.equal(res.statusCode, 200, res.body);
      const contracts = await prisma.contract.findMany({
        where: { id: { in: tokens.map((t) => t.contractId) } },
        select: { customerId: true },
      });
      const ids = new Set(contracts.map((c) => c.customerId));
      assert.equal(ids.size, 1);
      assert.equal(
        await prisma.customer.count({ where: { identityNumber: identity.toLowerCase(), isActive: true } }),
        1,
      );
      return { tokens, customerId: [...ids][0]! };
    }

    test("concurrent same-identity form submissions (2) resolve to one customer", async () => {
      await concurrentSameIdentityFormSubmits(2, "8a", "two");
    });

    test("concurrent same-identity form submissions resolve to one customer", async () => {
      await concurrentSameIdentityFormSubmits(3, "8", "three");
    });

    test("concurrent same-identity form submissions (7) resolve to one customer", async () => {
      await concurrentSameIdentityFormSubmits(7, "8b", "seven");
    });

    test("concurrent different identities create distinct customers", async () => {
      const tokens = await Promise.all([offerToken(), offerToken()]);
      for (const [i, t] of tokens.entries()) {
        await seedIdentity(t.token, `DL-DIFF-${i}-${t.token.slice(0, 4)}`);
      }
      const results = await Promise.all(
        tokens.map((t, i) =>
          postFormOnly(t.token, {
            name: `Diff ${i}`,
            mobile: `+9715009${run.slice(-5)}${i}d`,
            identityNumber: `784-diff-${i}-${run}`,
          }),
        ),
      );
      for (const res of results) assert.equal(res.statusCode, 200, res.body);
      const contracts = await prisma.contract.findMany({
        where: { id: { in: tokens.map((t) => t.contractId) } },
        select: { customerId: true },
      });
      const ids = new Set(contracts.map((c) => c.customerId));
      assert.equal(ids.size, 2);
    });

    test("resolvePublicFormCustomerId rejects rebinding an existing contract customer", async () => {
      const { withTransaction } = await import("src/lib/db/transaction");
      const { resolvePublicFormCustomerId } = await import(
        "src/modules/contracts/contract-customer-materialization"
      );
      const mobile = `+9715009${run.slice(-5)}9`;
      const identity = `784-rebind-${run}`;
      const wrong = await prisma.customer.create({
        data: {
          name: "Wrong",
          mobile,
          identityNumber: `784-other-${run}`,
          drivingLicenseNumber: `DL-WRONG-${run}`,
          drivingLicenseExpiry: new Date("2031-06-01"),
        },
      });
      const ctx = await offerToken();
      await seedIdentity(ctx.token, `DL-REBIND-${run}`);
      await prisma.contract.update({ where: { id: ctx.contractId }, data: { customerId: wrong.id } });

      await assert.rejects(
        () =>
          withTransaction(prisma, (tx) =>
            resolvePublicFormCustomerId(
              tx,
              ctx.contractId,
              {
                name: "Rebind",
                mobile,
                email: null,
                nationality: "AE",
                identityNumber: identity,
                passportNumber: null,
                drivingLicenseNumber: `DL-REBIND-${run}`,
                drivingLicenseExpiry: new Date("2031-06-01"),
                address: null,
                dateOfBirth: null,
                drivingLicenseIssueDate: null,
                drivingLicensePlaceOfIssue: null,
              },
              wrong.id,
            ),
          ),
        isIdentityAmbiguous,
      );
    });
  });
}
