import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { foldPlateText, parsePortalPlate, plateMatchKey } from "src/modules/integrations/tars-portal/plate";

describe("portal plates", () => {
  const full = [
    "A 12345", "Dubai A 12345", "DUBAI A 12345", "DXB-A-12345", "دبي A 12345",
    "دبي A ١٢٣٤٥", "DXB A ۱۲۳۴۵", "\u200fA\u200e 12345", "A_12345", "A/12345",
    "A.12345", "  a   12345  ", "AUH A 12345", "أبوظبي A 12345", "ابوظبي A 12345",
    "الشارقة A 12345", "عجمان A 12345", "أم القيوين A 12345", "رأس الخيمة A 12345",
    "الفجيرة A 12345", "SHJ A 12345", "AJM A 12345", "UAQ A 12345", "RAK A 12345", "FUJ A 12345",
  ];
  for (const raw of full) it(`normalizes ${raw}`, () => {
    assert.equal(parsePortalPlate(raw).key, "A|12345");
    assert.equal(parsePortalPlate(raw).confidence, "FULL");
  });
  it("canonical candidates and emirate", () => {
    assert.deepEqual(parsePortalPlate("DXB-A-12345").canonical, ["DUBAI A 12345", "A 12345", "12345"]);
    assert.equal(parsePortalPlate("AUH A 12345").emirate, "ABU DHABI");
    assert.equal(parsePortalPlate("دبي A 12345").emirate, "DUBAI");
    assert.equal(foldPlateText("دبي A ١٢٣٤٥"), "DUBAI A 12345");
  });
  it("supports number-only and preserves leading zeroes", () => {
    assert.equal(parsePortalPlate("12345").confidence, "NUMBER_ONLY");
    assert.equal(parsePortalPlate("DUBAI 00123").number, "00123");
    assert.equal(parsePortalPlate("12345").key, null);
  });
  it("supports one to three code letters", () => {
    for (const code of ["A", "AB", "ABC"]) assert.equal(plateMatchKey(`${code} 1`), `${code}|1`);
  });
  it("rejects junk, extra tokens and unknown plates", () => {
    for (const value of ["", "NOT A 12345", "ABCD 12345", "A 12345 extra", "CUSTOM-PLATE"]) {
      assert.equal(parsePortalPlate(value).confidence, "NONE");
      assert.equal(plateMatchKey(value), null);
    }
    assert.deepEqual(parsePortalPlate("CUSTOM-PLATE").canonical, ["CUSTOM-PLATE"]);
  });
  it("structured fields and contradictions", () => {
    assert.equal(parsePortalPlate({ emirate: "DXB", code: "A", number: "١٢٣٤٥" }).key, "A|12345");
    assert.equal(parsePortalPlate({ raw: "DXB A 12345", emirate: "AUH" }).confidence, "NONE");
    assert.equal(parsePortalPlate({ raw: "A 12345", code: "B" }).confidence, "NONE");
    assert.equal(plateMatchKey("12345", "A"), "A|12345");
    assert.equal(parsePortalPlate({ code: "A", number: "12345" }).key, "A|12345");
    assert.equal(parsePortalPlate({ emirate: "SHJ", code: "B", number: "99" }).emirate, "SHARJAH");
    assert.notEqual(parsePortalPlate("A 12345").key, parsePortalPlate("B 12345").key);
    assert.equal(parsePortalPlate("12345").key, null);
  });
});
