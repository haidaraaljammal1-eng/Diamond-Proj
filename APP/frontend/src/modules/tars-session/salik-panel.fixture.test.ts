import { test } from "node:test";
import assert from "node:assert/strict";
import { salikEliteWithUnverifiedViolations, salikPanelFixture } from "./salik-panel.fixture.ts";

test("synthetic Salik panel fixture isolates ELITE and UNIQUE feeds", () => {
  assert.equal(salikPanelFixture.length, 2);
  assert.equal(salikPanelFixture[0]?.code, "ELITE");
  assert.equal(salikPanelFixture[1]?.code, "UNIQUE");
  assert.equal(salikPanelFixture[0]?.snapshot.feeds.pending?.rows.length, 256);
  assert.ok((salikPanelFixture[0]?.snapshot.feeds.trips?.rows.length ?? 0) >= 20);
  assert.equal(salikPanelFixture[1]?.status, "STALE");
  assert.equal(salikPanelFixture[1]?.snapshot.feeds.trips?.warning, "COUNT_MISMATCH");
  assert.equal(salikPanelFixture[0]?.snapshot.feeds.violations?.warning, undefined);
  assert.equal(
    salikEliteWithUnverifiedViolations().snapshot.feeds.violations?.warning,
    "UNVERIFIED",
  );
  assert.ok(
    salikPanelFixture[0]?.snapshot.feeds.pending?.rows.every((row) => row.ref.startsWith("E-")),
  );
  assert.ok(
    salikPanelFixture[1]?.snapshot.feeds.pending?.rows.every((row) => row.ref.startsWith("U-")),
  );
});