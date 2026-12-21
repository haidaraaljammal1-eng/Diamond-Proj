import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import type { FastifyInstance } from "fastify";
import { PERMISSIONS } from "src/constants/permissions";
import { FN } from "src/lib/rbac/functional-permissions/keys";
import { assertTestDatabaseUrl } from "src/lib/db/integration-database-guard";
import { RecordManualRegistrationSchema } from "src/modules/contracts/manual-registration.schema";

const run = process.env.RUN_INTEGRATION === "true";
const stamp = Date.now().toString(36);
let app: FastifyInstance;
let ownToken: string, readToken: string, carOutOnlyToken: string, functionalToken: string;
let ownUserId: number;
let own: string,
  sameCompany: string,
  otherCompany: string,
  outsideScope: string,
  preHandover: string,
  attempted: string,
  functional: string;
const ref = `SYN-MANUAL-${stamp}`;

before(async () => {
  if (!run) return;
  assertTestDatabaseUrl(process.env.DATABASE_URL ?? "");
  process.env.TARS_PORTAL_ENABLED = "false";
  process.env.FUNCTIONAL_RBAC_V2_ENABLED = "false";
  process.env.SCHEDULER_ENABLED = "false";
  const { buildApp } = await import("src/app");
  const { hashPassword } = await import("src/lib/security/password");
  app = await buildApp();
  const db = app.prisma;
  const password = "Synthetic-fixture-93";
  const passwordHash = await hashPassword(password);
  async function makeUser(label: string, permissions: string[]) {
    const email = `${label}-${stamp}@example.test`;
    const user = await db.user.create({
      data: { email, passwordHash, status: "ACTIVE" },
    });
    const role = await db.role.create({
      data: { key: `${label}_${stamp}`, name: label },
    });
    await db.userRole.create({ data: { userId: user.id, roleId: role.id } });
    for (const key of permissions) {
      const permission = await db.permission.upsert({
        where: { key },
        update: {},
        create: { key, category: "contracts", description: key },
      });
      await db.rolePermission.create({
        data: { roleId: role.id, permissionId: permission.id },
      });
    }
    const response = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email, password },
    });
    assert.equal(response.statusCode, 200, response.body);
    return { id: user.id, token: response.json().data.accessToken as string };
  }
  const readers = await makeUser("reader", [PERMISSIONS.CONTRACTS_READ]);
  const staff = await makeUser("operator", [
    PERMISSIONS.CONTRACTS_READ,
    PERMISSIONS.CONTRACTS_CAR_OUT,
  ]);
  const carOutOnly = await makeUser("caroutonly", [PERMISSIONS.CONTRACTS_CAR_OUT]);
  const v2 = await makeUser("functional", [
    FN.contracts.viewPage,
    FN.contracts.operationsClosure,
  ]);
  ownUserId = staff.id;
  ownToken = staff.token;
  readToken = readers.token;
  carOutOnlyToken = carOutOnly.token;
  functionalToken = v2.token;
  const companies = await Promise.all(
    ["ONE", "TWO"].map((part) =>
      db.operatingCompany.create({
        data: {
          code: `SYN${part}${stamp}`.toUpperCase(),
          displayName: part,
          legalNameAr: part,
          legalNameEn: part,
          accentColor: "#CCCCCC",
        },
      }),
    ),
  );
  async function makeContract(
    index: number,
    label: string,
    assigned: number | null,
    carOut = true,
  ) {
    const companyId = companies[index]!.id;
    const vehicle = await db.vehicle.create({
      data: {
        companyId,
        vehicleName: "Synthetic car",
        plateNumber: `SYN${stamp}${label}`,
      },
    });
    const at = new Date("2026-10-01T20:00:00Z");
    const row = await db.contract.create({
      data: {
        companyId,
        vehicleId: vehicle.id,
        createdByUserId: staff.id,
        assignedEmployeeUserId: assigned,
        contractNumber: `SYN-${stamp}-${label}`,
        status: carOut ? "ACTIVE" : "PAID",
        priceType: "DAILY",
        rentalDays: 1,
        durationUnit: "DAY",
        durationValue: 1,
        agreedAmount: 100,
        activatedAt: carOut ? at : null,
        ...(carOut
          ? {
              carOut: {
                create: {
                  performedByUserId: staff.id,
                  occurredAt: at,
                  mileageOut: 0,
                  fuelOut: "1/2",
                },
              },
            }
          : {}),
      },
    });
    return row.id;
  }
  own = await makeContract(0, "own", staff.id);
  sameCompany = await makeContract(0, "same", null);
  otherCompany = await makeContract(1, "other", staff.id);
  outsideScope = await makeContract(0, "reader", readers.id);
  preHandover = await makeContract(0, "pre", staff.id, false);
  attempted = await makeContract(0, "attempted", staff.id);
  functional = await makeContract(0, "functional", v2.id);
  await db.tarsContractIntegration.create({
    data: { contractId: attempted, externalRentalDid: "SYNTHETIC-HISTORIC" },
  });
});
after(async () => {
  if (app) await app.close();
});

function get(id: string, token: string) {
  return app.inject({
    method: "GET",
    url: `/contracts/${id}/manual-registration`,
    headers: { authorization: `Bearer ${token}` },
  });
}
function put(id: string, token: string, value: string, confirmed = true) {
  return app.inject({
    method: "PUT",
    url: `/contracts/${id}/manual-registration`,
    headers: { authorization: `Bearer ${token}` },
    payload: { reference: value, confirmed },
  });
}

test("the body requires confirmation and a bounded reference, and rejects supplied scope", () => {
  assert.deepEqual(
    RecordManualRegistrationSchema.parse({ reference: " A-01/2 ", confirmed: true }),
    { reference: "A-01/2", confirmed: true },
  );
  for (const body of [
    { reference: "A", confirmed: false },
    { reference: " ", confirmed: true },
    { reference: "x".repeat(81), confirmed: true },
    { reference: "<script>", confirmed: true },
    { reference: "A", confirmed: true, companyId: 1 },
  ])
    assert.equal(RecordManualRegistrationSchema.safeParse(body).success, false);
});

test(
  "staff scope, lifecycle, conflicts, idempotency, audit, and isolation",
  { skip: !run },
  async () => {
    assert.equal((await get(own, "invalid-token")).statusCode, 401);
    const initial = await get(own, ownToken);
    assert.equal(initial.statusCode, 200, initial.body);
    assert.equal(initial.json().data.status, "PENDING");
    assert.ok(initial.json().data.missing.includes("customer.mobile"));
    assert.ok(initial.json().data.missing.includes("agreement.endAt"));
    assert.ok(!initial.json().data.missing.includes("fuelOutEighths"));
    assert.equal((await get(outsideScope, ownToken)).statusCode, 404);
    assert.equal((await put(outsideScope, ownToken, ref)).statusCode, 404);
    assert.equal((await get(outsideScope, readToken)).json().data.canRecord, false);
    assert.equal((await put(outsideScope, readToken, ref)).statusCode, 403);
    assert.equal((await put(own, carOutOnlyToken, ref)).statusCode, 403);
    assert.equal((await put(preHandover, ownToken, ref)).statusCode, 409);
    assert.equal((await put(attempted, ownToken, ref)).statusCode, 409);
    assert.equal((await put(own, ownToken, ref, false)).statusCode, 422);
    process.env.TARS_PORTAL_ENABLED = "true";
    try {
      assert.equal((await put(own, ownToken, ref)).statusCode, 409);
    } finally {
      process.env.TARS_PORTAL_ENABLED = "false";
    }
    const [saved, repeated] = await Promise.all([
      put(own, ownToken, ` ${ref} `),
      put(own, ownToken, ref),
    ]);
    assert.equal(saved.statusCode, 200, saved.body);
    assert.equal(repeated.statusCode, 200, repeated.body);
    assert.deepEqual(repeated.json().data, saved.json().data);
    assert.equal((await get(own, ownToken)).json().data.reference, ref);
    assert.equal(
      (await put(own, ownToken, `${ref}-change`)).json().error.context.reason,
      "MANUAL_REFERENCE_EXISTS",
    );
    assert.equal(
      (await put(sameCompany, ownToken, ref)).json().error.context.reason,
      "MANUAL_REFERENCE_IN_USE",
    );
    assert.equal((await put(otherCompany, ownToken, ref)).statusCode, 200);
    const db = app.prisma;
    const audits = await db.auditLog.findMany({
      where: { entityId: own, action: "contract.manual_tars_reference_recorded" },
    });
    assert.equal(audits.length, 1);
    assert.equal(audits[0]!.actorUserId, ownUserId);
    assert.equal(
      (await db.contract.findUniqueOrThrow({ where: { id: own } })).status,
      "ACTIVE",
    );
    assert.equal(
      await db.tarsContractIntegration.count({ where: { contractId: own } }),
      0,
    );
    assert.equal(await db.tarsOperation.count({ where: { contractId: own } }), 0);
    assert.equal(await db.tarsPortalJob.count({ where: { contractId: own } }), 0);

    const { setTarsProviderForTests } =
      await import("src/modules/integrations/tars/tars.provider");
    const { TarsUnconfiguredProvider } =
      await import("src/modules/integrations/tars/providers/tars-unconfigured.provider");
    const { createTarsIntegrationService } =
      await import("src/modules/integrations/tars/tars.service");
    let providerCalled = false;
    const company = await db.contract.findUniqueOrThrow({
      where: { id: own },
      select: { company: { select: { code: true } } },
    });
    const localProbe = new TarsUnconfiguredProvider(company.company.code);
    Object.defineProperty(localProbe, "configured", { value: true });
    localProbe.createRental = async () => {
      providerCalled = true;
      throw new Error("No provider may run in this test");
    };
    setTarsProviderForTests(localProbe);
    try {
      await assert.rejects(
        createTarsIntegrationService(app).execute(own, "CREATE_RENTAL"),
        {
          context: {
            reason: "TARS_OPERATION_ALREADY_COMPLETED",
            operationType: "CREATE_RENTAL",
          },
        },
      );
      assert.equal(providerCalled, false);
      assert.equal(await db.tarsOperation.count({ where: { contractId: own } }), 0);
    } finally {
      setTarsProviderForTests(undefined);
    }
  },
);

test(
  "functional RBAC preserves view and Car-Out capabilities",
  { skip: !run },
  async () => {
    process.env.FUNCTIONAL_RBAC_V2_ENABLED = "true";
    try {
      assert.equal((await get(functional, functionalToken)).statusCode, 200);
      assert.equal((await put(functional, functionalToken, `${ref}-v2`)).statusCode, 200);
    } finally {
      process.env.FUNCTIONAL_RBAC_V2_ENABLED = "false";
    }
  },
);
