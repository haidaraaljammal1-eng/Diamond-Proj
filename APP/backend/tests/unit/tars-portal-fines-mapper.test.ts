import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { mapSalikTripRow } from "src/modules/integrations/tars-portal/fines/fines.mapper";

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
  });
});