import { test } from "node:test";
import assert from "node:assert/strict";
import {
  salikBeginAllowed,
  salikCatchUp,
} from "../../src/modules/integrations/tars-portal/salik/slot-recovery";

test("missed slot allows single coalesced begin", () => {
  const now = 1_000_000;
  const read = {
    slot: 10,
    status: "OK",
    expiresAt: new Date(now - 60_000),
  };
  assert.equal(salikCatchUp(read, 12), true);
  assert.equal(salikBeginAllowed(read, 12, now), true);
});

test("completed current hour blocks duplicate", () => {
  const now = 1_000_000;
  const read = { slot: 12, status: "OK", expiresAt: new Date(now + 60_000) };
  assert.equal(salikBeginAllowed(read, 12, now), false);
});

test("stale READING reclaim in same hour", () => {
  const now = 1_000_000;
  const read = { slot: 12, status: "READING", expiresAt: new Date(now - 1) };
  assert.equal(salikBeginAllowed(read, 12, now), true);
});