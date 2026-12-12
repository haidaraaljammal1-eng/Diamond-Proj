import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mapToTarsCountry } from "./map-country.ts";
import { TARS_COUNTRIES } from "../constants/tars-intake.ts";

describe("mapToTarsCountry", () => {
  it("passes through exact list values case-insensitively", () => {
    assert.equal(mapToTarsCountry("India"), "India");
    assert.equal(mapToTarsCountry("united arab emirates"), "United Arab Emirates");
    assert.equal(mapToTarsCountry("  Saudi  Arabia "), "Saudi Arabia");
  });

  it("maps ISO codes and demonyms onto the list", () => {
    assert.equal(mapToTarsCountry("IN"), "India");
    assert.equal(mapToTarsCountry("IND"), "India");
    assert.equal(mapToTarsCountry("Indian"), "India");
    assert.equal(mapToTarsCountry("UAE"), "United Arab Emirates");
    assert.equal(mapToTarsCountry("Emirati"), "United Arab Emirates");
    assert.equal(mapToTarsCountry("SYR"), "Syria");
    assert.equal(mapToTarsCountry("Syrian"), "Syria");
    assert.equal(mapToTarsCountry("GB"), "United Kingdom");
    assert.equal(mapToTarsCountry("British"), "United Kingdom");
    assert.equal(mapToTarsCountry("USA"), "United States");
    assert.equal(mapToTarsCountry("Filipino"), "Philippines");
  });

  it("returns null for empty or unmappable values", () => {
    assert.equal(mapToTarsCountry(null), null);
    assert.equal(mapToTarsCountry(""), null);
    assert.equal(mapToTarsCountry("Atlantis"), null);
  });

  it("every mapped value belongs to the portal country list", () => {
    for (const sample of ["indian", "UAE", "syrian", "American", "QAT", "Omani"]) {
      assert.ok(
        (TARS_COUNTRIES as readonly string[]).includes(mapToTarsCountry(sample)!),
        `${sample} must map onto the list`,
      );
    }
  });
});
