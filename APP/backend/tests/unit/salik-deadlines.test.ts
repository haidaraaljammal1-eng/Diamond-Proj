import { test } from "node:test";
import assert from "node:assert/strict";
import {
  collectDeadlineNotices,
  parsePortalDeadline,
  pendingDeadlineThreshold,
} from "../../src/modules/integrations/tars-portal/salik/deadlines";

test("parse Arabic portal deadline in Dubai time", () => {
  const ms = parsePortalDeadline("29 ديسمبر 2026 11:59:59 ص");
  assert.ok(ms);
  assert.equal(new Date(ms!).toISOString(), "2026-12-29T07:59:59.000Z");
});

test("48h and 24h thresholds from remaining time", () => {
  const now = Date.UTC(2026, 11, 27, 8, 0, 0);
  const d48 = now + 36 * 3_600_000;
  const d24 = now + 12 * 3_600_000;
  assert.equal(pendingDeadlineThreshold(d48, now), "48h");
  assert.equal(pendingDeadlineThreshold(d24, now), "24h");
  assert.equal(pendingDeadlineThreshold(now - 1000, now), null);
});

test("collect notices skips paid and past deadlines", () => {
  const now = Date.UTC(2026, 11, 27, 8, 0, 0);
  const rows = [
    {
      ref: "1",
      plate: "A",
      at: "t",
      place: "p",
      amount: 100,
      due: 100,
      expires: "29 ديسمبر 2026 11:59:59 ص",
    },
    {
      ref: "2",
      plate: "B",
      at: "t",
      place: "p",
      amount: 0,
      due: 0,
      expires: "29 ديسمبر 2026 11:59:59 ص",
    },
  ];
  const notices = collectDeadlineNotices(rows, now);
  assert.equal(notices.length, 1);
  assert.equal(notices[0]?.threshold, "48h");
});