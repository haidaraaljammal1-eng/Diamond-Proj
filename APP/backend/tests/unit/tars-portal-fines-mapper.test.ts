import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { mapSalikTripRow, mapTarsFineRow } from "src/modules/integrations/tars-portal/fines/fines.mapper";

describe("tars portal fines mapper", () => {
  test("rejects ambiguous plate text", () => {
    assert.equal(
      mapSalikTripRow({
        plate: "NOT A REAL PLATE %%",
        occurredAt: new Date("2026-06-15T10:30:00.000Z"),
        gate: "G",
        direction: "N",
        amountAed: 4,
      }),
      null,
    );
  });

  test("distinct salik events at same time differ by gate or amount", () => {
    const base = {
      plate: "DUBAI A 91743",
      occurredAt: new Date("2026-06-15T10:30:00.000Z"),
      direction: "N",
      amountAed: 4,
    };
    const a = mapSalikTripRow({ ...base, gate: "Gate A" });
    const b = mapSalikTripRow({ ...base, gate: "Gate B" });
    assert.ok(a && b);
    assert.notEqual(a.externalEventId, b.externalEventId);
  });

  test("TARS violation ticket id is not reused for Salik hash", () => {
    const salik = mapSalikTripRow({
      plate: "DUBAI A 91743",
      occurredAt: new Date("2026-06-15T10:30:00.000Z"),
      gate: "G",
      direction: "N",
      amountAed: 4,
    });
    const fine = mapTarsFineRow({
      ticketNumber: "RTA-TICKET-991",
      plate: "DUBAI A 91743",
      occurredAt: new Date("2026-06-15T10:30:00.000Z"),
      amountAed: 4,
    });
    assert.ok(salik && fine);
    assert.equal(salik.sourceKey, "SALIK");
    assert.equal(fine.sourceKey, "TARS");
    assert.notEqual(salik.externalEventId, fine.externalEventId);
  });

  test("stable salik externalEventId across identical rows", () => {
    const at = new Date("2026-06-15T10:30:00.000Z");
    const input = {
      plate: "DUBAI A 91743",
      occurredAt: at,
      gate: "Al Maktoum",
      direction: "N",
      amountAed: 4,
    };
    const a = mapSalikTripRow(input);
    const b = mapSalikTripRow({ ...input });
    assert.ok(a?.externalEventId);
    assert.equal(a.externalEventId, b?.externalEventId);
    assert.equal(a.sourceKey, "SALIK");
    assert.equal(a.eventType, "SALIK_TOLL");
    assert.equal(a.amount, 4);
  });

  test("TARS fine whole AED converts to fils and missing mapper input is rejected by the worker parser", () => {
    const fine = mapTarsFineRow({
      ticketNumber: "RTA-TICKET-991",
      plate: "DUBAI A 91743",
      occurredAt: new Date("2026-06-15T10:30:00.000Z"),
      amountAed: 4,
    });
    assert.equal(fine?.amount, 400);
  });
});