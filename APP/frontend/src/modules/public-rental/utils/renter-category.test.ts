import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { deriveRenterCategory } from "./renter-category.ts";

describe("deriveRenterCategory (intake form)", () => {
  it("Emirates ID present => RESIDENT", () => {
    assert.equal(
      deriveRenterCategory({ emiratesId: "784-1990-1234567-1", nationality: "Indian" }),
      "RESIDENT",
    );
  });

  it("GCC nationality => GCC", () => {
    assert.equal(deriveRenterCategory({ emiratesId: null, nationality: "AE" }), "GCC");
    assert.equal(
      deriveRenterCategory({ emiratesId: null, nationality: "Saudi Arabia" }),
      "GCC",
    );
    assert.equal(deriveRenterCategory({ emiratesId: null, nationality: "qatari" }), "GCC");
    assert.equal(deriveRenterCategory({ emiratesId: "", nationality: "Kuwaiti" }), "GCC");
  });

  it("anything else => TOURIST", () => {
    assert.equal(deriveRenterCategory({ emiratesId: null, nationality: "Indian" }), "TOURIST");
    assert.equal(deriveRenterCategory({ emiratesId: null, nationality: null }), "TOURIST");
    assert.equal(deriveRenterCategory({ emiratesId: undefined, nationality: "" }), "TOURIST");
  });
});
