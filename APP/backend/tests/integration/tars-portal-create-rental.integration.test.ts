import { fixtureDocuments } from "tests/fixtures/uae-documents";
import { describe, test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import { companyId as resolveCompanyId } from "tests/helpers/operating-company";
import { startFakeTarsPortal } from "tests/fixtures/fake-tars-portal/server";
import { buildWorkerDbApp, createDbWorkerTransport } from "src/tars-worker/transport/db.transport";
import { createWorkerRunner } from "src/tars-worker/runner";
import { createWorkerId } from "src/tars-worker/worker-id";
import {
  getCompanyPortalContext,
  shutdownBrowserContexts,
} from "src/tars-worker/browser/context-manager";
import { createPortalJobQueue } from "src/modules/integrations/tars-portal/portal-job.queue";
import {
  CREATE_RENTAL_PAYLOAD_SCHEMA,
  CREATE_RENTAL_STAGE,
  type TarsCreateRentalPayload,
} from "src/modules/integrations/tars/tars-create-rental.payload";
import { seedFreshPortalEgress } from "tests/helpers/portal-egress-seed";

const RUN = process.env.RUN_INTEGRATION === "true" && Boolean(process.env.TEST_DATABASE_URL);

if (!RUN) {
  test("tars portal create rental skipped", { skip: true });
} else {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;
  process.env.TARS_PORTAL_DRY_RUN_DEFAULT = "false";
  process.env.TARS_PORTAL_SELECTORS_FILE = path.join(
    __dirname,
    "../fixtures/fake-tars-portal/selectors.json",
  );
  process.env.FILE_STORAGE_DIR = mkdtempSync(path.join(os.tmpdir(), "tars-create-rental-evidence-"));

  function typedPayload(overrides: Partial<TarsCreateRentalPayload> = {}): TarsCreateRentalPayload {
    const payload: TarsCreateRentalPayload = {
      schema: CREATE_RENTAL_PAYLOAD_SCHEMA,
      company: { companyId: 0, companyCode: "ELITE" },
      contract: { contractId: "p8-contract", contractNumber: "P8-TEST" },
      customer: {
        firstName: "Aisha",
        lastName: "Al Mansoori",
        gender: "FEMALE",
        dateOfBirth: "1998-04-12",
        nationality: "IN",
        category: "TOURIST",
        mobile: "+971500000001",
        address: "123 Palm St",
        city: null,
        region: null,
        country: null,
        passportNumber: "P1234567",
        passportIssueDate: "2020-01-01",
        passportExpiryDate: "2030-01-01",
        passportIssuer: "IN",
        emiratesId: null,
        licenseNumber: "DL-9001",
        licenseIssueDate: "2019-05-01",
        licenseExpiryDate: "2029-05-01",
        licensePlaceOfIssue: "Mumbai",
      },
      vehicle: { plateNumber: "DUBAI A 12345", plateCode: "A" },
      agreement: {
        startAt: new Date("2026-12-12T09:00:00.000Z").toISOString(),
        endAt: new Date("2026-12-14T09:00:00.000Z").toISOString(),
      },
      fuelOutEighths: 8,
      mileageOut: 15420,
      contractPdf: { contractNumber: "P8-TEST" },
      employeeTarsName: "Omar Staff",
      missing: [],
      ...overrides,
    };
    return payload;
  }

  describe("tars portal create rental flow (single job)", { concurrency: false }, () => {
    let app: Awaited<ReturnType<typeof buildWorkerDbApp>>;
    let fake: Awaited<ReturnType<typeof startFakeTarsPortal>>;
    let companyIdNum = 0;
    const workerId = createWorkerId();

    async function enqueueCreate(
      queue: ReturnType<typeof createPortalJobQueue>,
      payload: TarsCreateRentalPayload,
      extra: { dedupeKey: string; externalRentalDid?: string | null },
    ) {
      payload.company.companyId = companyIdNum;
      await fixtureDocuments(app, companyIdNum, payload.contract.contractId);
      return queue.enqueue({
        companyId: companyIdNum,
        portal: "TARS",
        kind: "CREATE_RENTAL",
        stage: CREATE_RENTAL_STAGE,
        dedupeKey: extra.dedupeKey,
        contractId: payload.contract.contractId,
        contractNumber: payload.contract.contractNumber,
        externalRentalDid: extra.externalRentalDid ?? null,
        payload: {
          ...(payload as unknown as Record<string, unknown>),
          companyId: companyIdNum,
          portalBaseUrl: fake.baseUrl,
        },
        availableAt: new Date(0),
      });
    }

    // One worker identity for the file: egress gating is worker-scoped, so the
    // seed in before()/dry-run must name the claiming worker.
    const createWorker = `${workerId}-create`;

    function runner() {
      return createWorkerRunner({
        transport: createDbWorkerTransport(app),
        workerId: createWorker,
        prisma: app.prisma,
        app,
        notify: app.notify,
      });
    }

    before(async () => {
      fake = await startFakeTarsPortal();
      app = await buildWorkerDbApp();
      companyIdNum = await resolveCompanyId(app.prisma, "ELITE");
      const accounts = (
        await import("src/modules/integrations/tars-portal/portal-account.service")
      ).createPortalAccountService(app.prisma);
      await accounts.upsertAccount(companyIdNum, "TARS", { enabled: true, dryRun: false });
      await seedFreshPortalEgress(app.prisma, companyIdNum, "TARS", createWorker);
      await accounts.saveSession(companyIdNum, "TARS", JSON.stringify({ cookies: [], origins: [] }));
      await app.prisma.tarsPortalJob.deleteMany({
        where: { companyId: companyIdNum, kind: "CREATE_RENTAL" },
      });
    });

    after(async () => {
      await shutdownBrowserContexts();
      await fake.close();
      await app.close();
    });

    test("single-submit wizard captures rental DID and receipt", async () => {
      const queue = createPortalJobQueue(app.prisma);
      const job = await enqueueCreate(queue, typedPayload(), {
        dedupeKey: `P8-CREATE:${Date.now()}`,
      });
      assert.equal(await runner().runOnce(), true);
      const row = await app.prisma.tarsPortalJob.findUniqueOrThrow({ where: { id: job.id } });
      assert.equal(row.status, "SUCCEEDED");
      const result = row.result as { externalRentalDid?: string; externalReference?: string };
      assert.equal(result.externalRentalDid, "did-fake-P8-TEST");
      assert.equal(result.externalReference, "receipt-did-fake-P8-TEST");
    });

    test("create wizard structure matches the real portal (Dec 2026 recording)", async () => {
      const { chromium } = await import("playwright");
      const browser = await chromium.launch();
      try {
        const page = await browser.newPage();
        await page.goto(`${fake.baseUrl}/contract?flow=create&contractNumber=P8-STRUCT`);
        // Observed labels, exact wording.
        await page.locator("text=Enter vehicle details").waitFor();
        await page.locator('[data-testid="createStepNext1"]').click();
        await page.locator("text=Enter customer details").waitFor();
        await page.locator('[data-testid="createExistingCustomerSearch"]').waitFor();
        await page.getByText("Or", { exact: true }).waitFor();
        await page.locator("text=GCC National").waitFor();
        await page.locator("text=Passport Issued By").waitFor();
        // Split passport / licence inputs.
        await page.locator('[data-testid="createPassportNumberPart1"]').fill("P7654321");
        await page.locator('[data-testid="createLicenseNumberPart1"]').fill("DL-1");
        await page.locator('[data-testid="createStepNext2"]').click();
        await page.locator("text=Enter contract details").waitFor();
        await page.locator("text=Fuel / Battery Charge Level").waitFor();
        await page.locator("text=Select Employee").waitFor();
        // Signed-contract upload: drop zone wording, spinner, GUID chip.
        await page
          .getByTestId("createRentalUploadZone")
          .getByText("Drag and drop your files anywhere to upload", { exact: true })
          .waitFor();
        await page.locator('[data-testid="createRentalFile"]').setInputFiles({
          name: "synthetic.pdf",
          mimeType: "application/pdf",
          buffer: Buffer.from("%PDF-1.4 synthetic %%EOF"),
        });
        await page.locator('[data-testid="createRentalUploadButton"]').click();
        const chip = page.locator('[data-testid="createRentalUploadChip"]');
        await chip.waitFor();
        assert.match((await chip.textContent()) ?? "", /[0-9a-f-]{36}\.pdf/);
        await page.locator('[data-testid="createStepNext3"]').click();
        // Step 4: drivers table with the customer as the default row.
        await page.getByRole("columnheader", { name: "NAME", exact: true }).waitFor();
        await page.getByRole("columnheader", { name: "LICENSE", exact: true }).waitFor();
        await page.getByRole("columnheader", { name: "NATIONALITY", exact: true }).waitFor();
        await page.locator("text=ADD NEW DRIVER").waitFor();
        await page.locator('[data-testid="createStepNext4"]').click();
        // UNVERIFIED dark modal between steps 4 and 5.
        await page.locator('[data-testid="createStep4ConfirmModal"]').waitFor();
        await page.locator('[data-testid="createStep4Confirm"]').click();
        // Step 5: summary with attachment counters + declaration toggle.
        await page.locator('[data-testid="summaryCustomerAttachments"]').waitFor();
        assert.equal(
          await page.locator('[data-testid="summaryRentalAttachments"]').textContent(),
          "Rental (1)",
        );
        await page
          .locator("text=I hereby declare that I have provided the accurate information")
          .waitFor();
      } finally {
        await browser.close();
      }
    });

    test("missing required fields park the job on WAITING_INPUT with the precise list", async () => {
      const queue = createPortalJobQueue(app.prisma);
      const payload = typedPayload({
        contract: { contractId: "p8-missing", contractNumber: "P8-MISS" },
      });
      payload.customer.firstName = null;
      payload.customer.passportNumber = null;
      payload.missing = ["customer.firstName", "customer.passportNumber"];
      const job = await enqueueCreate(queue, payload, {
        dedupeKey: `P8-MISSING:${Date.now()}`,
      });
      assert.equal(await runner().runOnce(), true);
      const row = await app.prisma.tarsPortalJob.findUniqueOrThrow({ where: { id: job.id } });
      assert.equal(row.status, "WAITING_INPUT");
      assert.equal(row.stage, "MISSING_INPUT");
      assert.deepEqual((row.result as { missing?: string[] }).missing, [
        "customer.firstName",
        "customer.passportNumber",
      ]);
      assert.equal(row.externalRentalDid, null);
    });

    test("resume guard: an existing rental DID completes without another submit", async () => {
      const queue = createPortalJobQueue(app.prisma);
      const payload = typedPayload({
        contract: { contractId: "p8-resume", contractNumber: "P8-RESUME" },
      });
      const job = await enqueueCreate(queue, payload, {
        dedupeKey: `P8-RESUME:${Date.now()}`,
        externalRentalDid: "did-already-created",
      });
      assert.equal(await runner().runOnce(), true);
      const row = await app.prisma.tarsPortalJob.findUniqueOrThrow({ where: { id: job.id } });
      assert.equal(row.status, "SUCCEEDED");
      const result = row.result as { externalRentalDid?: string; resumed?: boolean };
      assert.equal(result.externalRentalDid, "did-already-created");
      assert.equal(result.resumed, true);
    });

    for (const fault of ["lost-ack", "lost-receipt"]) {
      test("no second submit on " + fault, async () => {
        const queue = createPortalJobQueue(app.prisma);
        const job = await enqueueCreate(
          queue,
          typedPayload({ contract: { contractId: "p8-" + fault, contractNumber: "P8-" + fault } }),
          { dedupeKey: "fault:" + fault },
        );
        const context = await getCompanyPortalContext({ companyId: companyIdNum, portal: "TARS" });
        let clicks = 0,
          arms = 0;
        try {
          await context.exposeBinding("reportSyntheticSubmit", () => {
            clicks++;
          });
          await context.addInitScript({
            content: `
            window.addEventListener("click",event=>{
              if(event.target.dataset.testid!=="createRentalSubmit")return;
              window.reportSyntheticSubmit();
              document.querySelector('[data-testid="external-reference"]').hidden=true;
            });
          `,
          });
          const transport = createDbWorkerTransport(app);
          const worker = createWorkerRunner({
            workerId: createWorker,
            transport: {
              ...transport,
              async recordSubmissionIntent(id, owner, intent) {
                await assert.rejects(transport.recordSubmissionIntent!(id, owner + "-stale", intent));
                arms++;
                await transport.recordSubmissionIntent!(id, owner, intent);
                if (fault === "lost-ack") throw Error("injected ACK loss");
              },
            },
          });
          assert.equal(await worker.runOnce(), true);
          const row = await app.prisma.tarsPortalJob.findUniqueOrThrow({ where: { id: job.id } });
          assert.equal(arms, 1);
          assert.equal(clicks, fault === "lost-ack" ? 0 : 1);
          assert.equal(row.status, "FAILED");
          assert.equal(row.errorCode, "UNKNOWN_OUTCOME");
          assert.equal(await worker.runOnce(), false);
        } finally {
          await shutdownBrowserContexts();
        }
      });
    }
    test("dry-run stops before the single submit with masked evidence", async () => {
      const accounts = (
        await import("src/modules/integrations/tars-portal/portal-account.service")
      ).createPortalAccountService(app.prisma);
      await accounts.upsertAccount(companyIdNum, "TARS", { enabled: true, dryRun: true });
      await seedFreshPortalEgress(app.prisma, companyIdNum, "TARS", createWorker);
      const queue = createPortalJobQueue(app.prisma);
      const payload = typedPayload({
        contract: { contractId: "p8-dry", contractNumber: "P8-DRY" },
      });
      const job = await enqueueCreate(queue, payload, {
        dedupeKey: `P8-DRY:${Date.now()}`,
      });
      assert.equal(await runner().runOnce(), true);
      const row = await app.prisma.tarsPortalJob.findUniqueOrThrow({ where: { id: job.id } });
      assert.equal(row.status, "FAILED");
      assert.equal(row.errorCode, "TARS_DRY_RUN");
      assert.ok(row.evidenceKey);
      assert.equal(row.externalRentalDid, null);
      await accounts.upsertAccount(companyIdNum, "TARS", { enabled: true, dryRun: false });
    });
  });
}
