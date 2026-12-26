import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { PrismaClient } from "@prisma/client";
import { companyId as testCompanyId } from "tests/helpers/operating-company";
import { ingestVerifiedSalikSnapshot } from "src/modules/integrations/tars-portal/salik/financial-ingest";
import { attachEligibleSalikEvents } from "src/modules/integrations/tars-portal/salik/financial-attach";
import { attachPendingRoadLiabilitiesForReconciliationInTx } from "src/modules/road-liabilities/road-liability-reconciliation-auto-attach";
import { withTransaction } from "src/lib/db/transaction";
import { sumFils } from "src/modules/money/fils";
import { computeTotalsBreakdown } from "src/modules/contracts/contracts-reconciliation";
import { createBusinessNotificationOutboxConsumer } from "src/modules/notification-delivery/business-notification-outbox.consumer";
import { createRoadLiabilityOutboxConsumer } from "src/modules/road-liabilities/road-liability-outbox-consumer";
import { setNotificationProviderForTests } from "src/modules/notification-delivery/notification.provider";
import {
  configureTestInvoiceSequences,
  drainInvoiceOutbox,
} from "tests/helpers/invoice-integration";

const RUN =
  process.env.RUN_INTEGRATION === "true" && Boolean(process.env.TEST_DATABASE_URL);

if (!RUN) {
  test("salik financial acceptance skipped", { skip: true });
} else {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;
  process.env.SALIK_FINANCIAL_INGEST_ENABLED = "true";
  process.env.SALIK_FINANCIAL_ATTACH_ENABLED = "true";

  describe("salik financial acceptance", { concurrency: false }, () => {
    let app: FastifyInstance;
    let prisma: PrismaClient;
    const run = String(Date.now()).slice(-6);
    let eliteId = 0;
    let uniqueId = 0;
    let eliteAccountId = "";
    let adminUserId = 0;
    let adminToken = "";
    let readerToken = "";
    let customerId = 0;
    const pushSends: string[] = [];
    const checked = () => new Date().toISOString();

    function auth(token: string) {
      return { authorization: `Bearer ${token}` };
    }

    async function ingest(feeds: Record<string, { rows: Array<Record<string, unknown>> }>) {
      return ingestVerifiedSalikSnapshot(app, {
        accountId: eliteAccountId,
        companyId: eliteId,
        grantAccount: "7000001",
        bodyAccount: "7000001",
        runId: randomUUID(),
        dryRun: false,
        failed: false,
        fresh: {
          feeds: Object.fromEntries(
            Object.entries(feeds).map(([name, feed]) => [
              name,
              { ...feed, checked: checked() },
            ]),
          ),
        } as never,
      });
    }

    async function seedUser(kind: "admin" | "reader") {
      const { hashPassword } = await import("src/lib/security/password");
      const { normalizeEmail } = await import("src/lib/security/normalize");
      const email = normalizeEmail(`salik-accept-${kind}-${run}@example.test`);
      const password = `salik-accept-${kind}-pass`;
      const role = await prisma.role.upsert({
        where: { key: `salik_accept_${kind}_${run}` },
        update: {},
        create: { key: `salik_accept_${kind}_${run}`, name: `salik_accept_${kind}_${run}` },
      });
      const keys =
        kind === "admin"
          ? [
              "violations.read",
              "violations.charge",
              "contracts.read",
              "contracts.reconcile",
              "finance.read",
              "invoices.read",
              "dashboard.read",
              "notifications.read",
            ]
          : ["violations.read", "dashboard.read"];
      for (const key of keys) {
        const perm = await prisma.permission.upsert({
          where: { key },
          update: {},
          create: { key, category: key.split(".")[0] ?? "violations", description: key },
        });
        await prisma.rolePermission.upsert({
          where: { roleId_permissionId: { roleId: role.id, permissionId: perm.id } },
          update: {},
          create: { roleId: role.id, permissionId: perm.id },
        });
      }
      const passwordHash = await hashPassword(password);
      await prisma.user.create({
        data: { email, name: `salik-accept-${kind}`, status: "ACTIVE", passwordHash },
      });
      const user = await prisma.user.findUniqueOrThrow({ where: { email } });
      await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });
      const login = await app.inject({
        method: "POST",
        url: "/auth/login",
        payload: { email, password },
      });
      assert.equal(login.statusCode, 200, login.body);
      return { userId: user.id, token: login.json().data.accessToken as string };
    }

    async function seedRental(input: {
      suffix: string;
      plate: string;
      mode: "CASH" | "ELECTRONIC";
      status?: "ACTIVE" | "RETOUT" | "REVIEW" | "CLOSED";
      companyId?: number;
    }) {
      const companyId = input.companyId ?? eliteId;
      const vehicle = await prisma.vehicle.create({
        data: {
          companyId,
          vehicleName: `Accept ${input.suffix}`,
          plateNumber: input.plate,
          operationalStatus: input.status === "ACTIVE" || !input.status ? "RENTED" : "AVAILABLE",
        },
      });
      const contract = await prisma.contract.create({
        data: {
          companyId,
          contractNumber: `ACC-${run}-${input.suffix}`,
          status: input.status ?? "ACTIVE",
          vehicleId: vehicle.id,
          customerId,
          createdByUserId: adminUserId,
          priceType: "DAILY",
          rentalDays: 3,
          durationValue: 3,
          durationUnit: "DAY",
          agreedAmount: 900,
          collectionMode: input.mode,
          carOut: {
            create: {
              performedByUserId: adminUserId,
              occurredAt: new Date("2026-12-10T06:00:00.000Z"),
              mileageOut: 10,
              fuelOut: "F",
            },
          },
          ...(input.status === "REVIEW" || input.status === "CLOSED" || input.status === "RETOUT"
            ? {
                carIn: {
                  create: {
                    performedByUserId: adminUserId,
                    occurredAt: new Date("2026-12-14T06:00:00.000Z"),
                    mileageIn: 40,
                    fuelIn: "1/2",
                  },
                },
              }
            : {}),
        },
      });
      return { vehicle, contract };
    }

    before(async () => {
      if (!/haidara_test(?:\?|$)/.test(process.env.DATABASE_URL ?? "")) {
        throw new Error("salik financial acceptance refuses to run unless DATABASE_URL is haidara_test");
      }
      const { buildApp } = await import("src/app");
      app = await buildApp();
      prisma = app.prisma;
      setNotificationProviderForTests({
        name: "pushover-test",
        configured: true,
        send: async (payload) => {
          pushSends.push(`${payload.title}\n${payload.message}`);
          return { success: true, provider: "pushover", requestId: `req-${pushSends.length}` };
        },
      });
      eliteId = await testCompanyId(prisma, "ELITE");
      uniqueId = await testCompanyId(prisma, "UNIQUE");
      const eliteAccount = await prisma.tarsPortalAccount.upsert({
        where: { companyId_portal: { companyId: eliteId, portal: "SALIK" } },
        update: { enabled: true, dryRun: false },
        create: { companyId: eliteId, portal: "SALIK", enabled: true, dryRun: false },
      });
      eliteAccountId = eliteAccount.id;
      await prisma.tarsPortalAccount.upsert({
        where: { companyId_portal: { companyId: uniqueId, portal: "SALIK" } },
        update: { enabled: true, dryRun: false },
        create: { companyId: uniqueId, portal: "SALIK", enabled: true, dryRun: false },
      });
      const admin = await seedUser("admin");
      adminUserId = admin.userId;
      adminToken = admin.token;
      readerToken = (await seedUser("reader")).token;
      customerId = (await prisma.customer.create({ data: { name: `Salik accept ${run}` } })).id;
      await configureTestInvoiceSequences(prisma);
      await prisma.salikFinancialPolicy.upsert({
        where: { companyId: eliteId },
        update: { financialEffectiveAt: new Date("2026-12-01T00:00:00.000Z") },
        create: { companyId: eliteId, financialEffectiveAt: new Date("2026-12-01T00:00:00.000Z") },
      });
    });

    after(async () => {
      setNotificationProviderForTests(undefined);
      await app.close();
    });

    test("coherent 2300 fils dataset matches dashboard, liabilities, contract, recon, cash ledger", async () => {
      const plate = `EA ${run}`;
      const { vehicle, contract } = await seedRental({
        suffix: "CASH",
        plate,
        mode: "CASH",
      });
      await ingest({
        trips: {
          rows: [
            { ref: `C630-${run}`, plate, at: "2026-12-12T10:00:00+04:00", place: "G1", amount: 630 },
            { ref: `C420-${run}`, plate, at: "2026-12-12T11:00:00+04:00", place: "G2", amount: 420 },
            { ref: `C0-${run}`, plate, at: "2026-12-12T12:00:00+04:00", place: "G3", amount: 0 },
          ],
        },
        parking: {
          rows: [
            {
              ref: `C1250-${run}`,
              plate,
              at: "2026-12-12T13:00:00+04:00",
              place: "Park",
              amount: 1250,
              due: 1250,
              paid: 0,
            },
          ],
        },
      });

      const liabilities = await prisma.roadLiability.findMany({
        where: { vehicleId: vehicle.id, authoritativeSourceKey: "SALIK_MONITOR" },
        orderBy: { amount: "asc" },
      });
      assert.equal(liabilities.length, 3);
      assert.equal(sumFils(liabilities.map((row) => row.amount ?? 0)), 2300);
      const zero = await prisma.salikCanonicalEvent.findFirstOrThrow({
        where: { officialRef: `C0-${run}` },
      });
      assert.equal(zero.amountFils, 0);
      assert.equal(zero.liabilityId, null);

      const summary = await app.inject({
        method: "GET",
        url: `/road-liabilities/summary?companyId=${eliteId}`,
        headers: auth(adminToken),
      });
      assert.equal(summary.statusCode, 200, summary.body);
      assert.equal(summary.json().data.confirmedOpenAmount, 2300);

      const dashboard = await app.inject({
        method: "GET",
        url: `/dashboard/overview?companyId=${eliteId}`,
        headers: auth(adminToken),
      });
      assert.equal(dashboard.statusCode, 200, dashboard.body);
      assert.equal(dashboard.json().data.roadLiabilities.outstandingAmount, 2300);

      const contractRes = await app.inject({
        method: "GET",
        url: `/contracts/${contract.id}`,
        headers: auth(adminToken),
      });
      assert.equal(contractRes.statusCode, 200, contractRes.body);
      assert.equal(contractRes.json().data.roadLiabilityFinance.outstandingTotal, 2300);

      await createRoadLiabilityOutboxConsumer(app).runRoadLiabilityOutboxCycle();
      await createBusinessNotificationOutboxConsumer(app).consumeOutbox();
      const arabic = pushSends.filter((row) => row.includes("درهم") && row.includes(`ACC-${run}-CASH`));
      assert.equal(arabic.length, 3);
      const inbox = await app.inject({
        method: "GET",
        url: "/notifications?page=1&pageSize=50",
        headers: auth(adminToken),
      });
      assert.equal(inbox.statusCode, 200, inbox.body);
      const inboxRows = inbox.json().data as Array<{ title: string; body: string }>;
      assert.ok(inboxRows.some((row) => row.body.includes("6.30") && row.body.includes(`ACC-${run}-CASH`)));

      const early = liabilities.find((row) => row.amount === 630);
      assert.ok(early);
      const earlyCollect = await app.inject({
        method: "POST",
        url: `/road-liabilities/${early.id}/collection/cash/confirm`,
        headers: { ...auth(adminToken), "idempotency-key": `acc-cash-${early.id}` },
      });
      assert.equal(earlyCollect.statusCode, 200, earlyCollect.body);

      await prisma.contractCarIn.create({
        data: {
          contractId: contract.id,
          performedByUserId: adminUserId,
          occurredAt: new Date("2026-12-14T06:00:00.000Z"),
          mileageIn: 40,
          fuelIn: "1/2",
        },
      });
      await prisma.contract.update({
        where: { id: contract.id },
        data: { status: "REVIEW" },
      });
      await withTransaction(prisma, async (tx) => {
        await attachPendingRoadLiabilitiesForReconciliationInTx(tx, contract.id, adminUserId);
      });
      const lines = await prisma.contractReconciliationLine.findMany({
        where: { reconciliation: { contractId: contract.id } },
      });
      const totals = computeTotalsBreakdown(lines);
      assert.equal(totals.salikToll, 420);
      assert.equal(totals.salikParking, 1250);
      assert.equal(totals.salik, 1670);

      const settled = await app.inject({
        method: "POST",
        url: `/contracts/${contract.id}/reconciliation/cash/settle`,
        headers: { ...auth(adminToken), "idempotency-key": `acc-recon-${run}` },
      });
      assert.equal(settled.statusCode, 200, settled.body);

      const payments = await prisma.contractPayment.findMany({
        where: { contractId: contract.id, status: "CONFIRMED" },
      });
      assert.equal(sumFils(payments.map((row) => row.amount)), 2300);
      const ledger = await prisma.financialLedgerEntry.findMany({
        where: { contractId: contract.id },
      });
      assert.equal(
        sumFils(ledger.filter((row) => row.amount > 0).map((row) => row.amount)),
        2300,
      );

      await drainInvoiceOutbox(app);
      const invoices = await app.inject({
        method: "GET",
        url: `/invoices?contractId=${contract.id}&page=1&pageSize=20`,
        headers: auth(adminToken),
      });
      assert.equal(invoices.statusCode, 200, invoices.body);
      const current = (invoices.json().data as Array<{ id: string; isCurrent: boolean }>).find(
        (row) => row.isCurrent,
      );
      assert.ok(current);
      const invoiceDetail = await app.inject({
        method: "GET",
        url: `/invoices/${current.id}`,
        headers: auth(adminToken),
      });
      assert.equal(invoiceDetail.statusCode, 200, invoiceDetail.body);
      const invoiceLines = invoiceDetail.json().data.lines as Array<{
        lineType: string;
        amount: number;
      }>;
      assert.equal(
        sumFils(
          invoiceLines
            .filter(
              (line) =>
                line.lineType.startsWith("ROAD_LIABILITY") ||
                line.lineType.startsWith("RECONCILIATION"),
            )
            .map((line) => line.amount),
        ),
        2300,
      );
      assert.equal(invoiceDetail.json().data.totalAmount, 2300);

      const statement = await app.inject({
        method: "GET",
        url: "/finance/statements/ELITE/pdf?periodType=MONTHLY&year=2026&month=12&locale=en",
        headers: auth(adminToken),
      });
      assert.equal(statement.statusCode, 200, statement.body);
      assert.match(String(statement.headers["content-type"] ?? ""), /pdf/);

      const afterSummary = await app.inject({
        method: "GET",
        url: `/road-liabilities/summary?companyId=${eliteId}`,
        headers: auth(adminToken),
      });
      assert.equal(afterSummary.json().data.confirmedOpenAmount, 0);
    });

    test("electronic ACTIVE stays unpaid, missing amount stays distinct, flags off skip attach", async () => {
      const plate = `EE ${run}`;
      const { vehicle } = await seedRental({
        suffix: "ELEC",
        plate,
        mode: "ELECTRONIC",
      });
      await ingest({
        trips: {
          rows: [
            { ref: `E630-${run}`, plate, at: "2026-12-12T10:00:00+04:00", place: "G", amount: 630 },
            { ref: `EMISS-${run}`, plate, at: "2026-12-12T11:00:00+04:00", place: "G", amount: null },
          ],
        },
      });
      const missing = await prisma.salikCanonicalEvent.findFirstOrThrow({
        where: { officialRef: `EMISS-${run}` },
      });
      assert.equal(missing.amountFils, null);
      assert.equal(missing.eligibility, "MISSING_AMOUNT");
      assert.equal(missing.liabilityId, null);
      const liability = await prisma.roadLiability.findFirstOrThrow({
        where: { vehicleId: vehicle.id, authoritativeExternalReference: `E630-${run}` },
      });
      assert.equal(liability.amount, 630);
      assert.equal(liability.collectionStatus, "OPEN");
      assert.equal(
        await prisma.contractPayment.count({
          where: { purpose: "ROAD_LIABILITY", contract: { vehicleId: vehicle.id } },
        }),
        0,
      );

      process.env.SALIK_FINANCIAL_ATTACH_ENABLED = "false";
      const plate2 = `EF ${run}`;
      const second = await seedRental({ suffix: "FLAG", plate: plate2, mode: "ELECTRONIC" });
      await ingest({
        trips: {
          rows: [
            { ref: `EFLAG-${run}`, plate: plate2, at: "2026-12-12T12:00:00+04:00", place: "G", amount: 420 },
          ],
        },
      });
      await attachEligibleSalikEvents(app, { accountId: eliteAccountId });
      assert.equal(
        await prisma.roadLiability.count({
          where: { vehicleId: second.vehicle.id, authoritativeSourceKey: "SALIK_MONITOR" },
        }),
        0,
      );
      process.env.SALIK_FINANCIAL_ATTACH_ENABLED = "true";
    });

    test("CLOSED late charge creates one post-close receivable and reader cannot collect", async () => {
      const plate = `EC ${run}`;
      const { vehicle, contract } = await seedRental({
        suffix: "CLOSED",
        plate,
        mode: "CASH",
        status: "CLOSED",
      });
      await ingest({
        trips: {
          rows: [
            { ref: `CLATE-${run}`, plate, at: "2026-12-12T10:00:00+04:00", place: "G", amount: 420 },
          ],
        },
      });
      const liability = await prisma.roadLiability.findFirstOrThrow({
        where: { vehicleId: vehicle.id, authoritativeExternalReference: `CLATE-${run}` },
      });
      const receivable = await prisma.contractPostCloseReceivable.findFirstOrThrow({
        where: { roadLiabilityId: liability.id },
      });
      assert.equal(receivable.amount, 420);
      assert.equal(
        (await prisma.contract.findUniqueOrThrow({ where: { id: contract.id } })).status,
        "CLOSED",
      );
      await drainInvoiceOutbox(app);
      const closedInvoices = await app.inject({
        method: "GET",
        url: `/invoices?contractId=${contract.id}&page=1&pageSize=20`,
        headers: auth(adminToken),
      });
      assert.equal(closedInvoices.statusCode, 200, closedInvoices.body);
      const closedCurrent = (
        closedInvoices.json().data as Array<{ id: string; isCurrent: boolean }>
      ).find((row) => row.isCurrent);
      assert.ok(closedCurrent);
      const closedDetail = await app.inject({
        method: "GET",
        url: `/invoices/${closedCurrent.id}`,
        headers: auth(adminToken),
      });
      assert.equal(closedDetail.statusCode, 200, closedDetail.body);
      const closedLines = closedDetail.json().data.lines as Array<{
        lineType: string;
        amount: number;
      }>;
      assert.equal(
        sumFils(
          closedLines
            .filter((line) => line.lineType.startsWith("ROAD_LIABILITY"))
            .map((line) => line.amount),
        ),
        420,
      );
      const denied = await app.inject({
        method: "POST",
        url: `/road-liabilities/${liability.id}/collection/cash/confirm`,
        headers: { ...auth(readerToken), "idempotency-key": `denied-${run}` },
      });
      assert.equal(denied.statusCode, 403);
    });
  });
}
