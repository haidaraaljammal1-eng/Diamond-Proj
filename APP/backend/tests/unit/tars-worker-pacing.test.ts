import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PACING_MAX_MS, PACING_MIN_MS, randomPacingDelayMs } from "src/tars-worker/browser/pacing";

describe("tars-worker pacing", () => {
  it("stays within human-delay bounds", () => {
    for (let i = 0; i < 20; i += 1) {
      const ms = randomPacingDelayMs();
      assert.ok(ms >= PACING_MIN_MS && ms <= PACING_MAX_MS);
    }
  });
});