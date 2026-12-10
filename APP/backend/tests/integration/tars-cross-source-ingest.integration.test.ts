import { describe, test, before, after } from "node:test";
import assert from "node:assert/strict";
import { companyId as resolveCompanyId } from "tests/helpers/operating-company";
import { mapSalikTripRow, mapTarsFineRow } from "src/modules/integrations/tars-portal/fines/fines.mapper";

const RUN =
  process.env.RUN_INTEGRATION === "true" && Boolean(process.env.TEST_DATABASE_URL);

if (!RUN) {
  test("tars cross-source ingest skipped", { skip: true });
} else {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL!;

  describe("cross-source road observation dedupe", () => {
    let app: Awaited<ReturnType<typeof import("src/app").buildApp>>;
    let companyIdNum = 0;
    let vehicleId = 0;
    const plate = "DUBAI A 91743";

    before(async () => {
      const { buildApp } = await import("src/app");
      app = await buildApp({ disableScheduler: true });
      companyIdNum = await resolveCompanyId(app.prisma, "ELITE");
      const vehicle = await app.prisma.vehicle.create({
        data: {
          companyId: companyIdNum,
          vehicleName: "Cross source",
          plateNumber: plate,
          operationalStatus: "AVAILABLE",
          dailyRate: 100,
        },
      });
      vehicleId = vehicle.id;
    });

    after(async () => {
      await app.close();
    });

    test("SALIK and TARS create separate liabilities; same source+id dedupes", async () => {
      const ingest = (await import("src/modules/road-liabilities/road-liability.service"))
        .createRoadLiabilityService(app);
      const at = new Date("2026-06-15T12:00:00.000Z");
      const salikObs = mapSalikTripRow({
        plate,
        occurredAt: at,
        gate: "A",
        direction: "N",
        amountAed: 4,
      });
      const fineObs = mapTarsFineRow({
        ticketNumber: "RTA-884422",
        plate,
        occurredAt: at,
        amountAed: 200,
      });
      assert.ok(salikObs && fineObs);

      const salik1 = await ingest.ingestRoadObservation({ ...salikObs, vehicleId });
      const fine1 = await ingest.ingestRoadObservation({ ...fineObs, vehicleId });
      assert.equal(salik1.duplicated, false);
      assert.equal(fine1.duplicated, false);
      assert.notEqual(salik1.liabilityId, fine1.liabilityId);

      const salik2 = await ingest.ingestRoadObservation({ ...salikObs, vehicleId });
      assert.equal(salik2.duplicated, true);
      assert.equal(salik2.liabilityId, salik1.liabilityId);

      const obsRows = await app.prisma.roadLiabilityObservation.findMany({
        where: { liability: { vehicleId } },
        select: { sourceKey: true, externalEventId: true },
      });
      assert.equal(obsRows.length, 2);
      assert.ok(obsRows.some((r) => r.sourceKey === "SALIK"));
      assert.ok(obsRows.some((r) => r.sourceKey === "TARS"));
    });
  });
}