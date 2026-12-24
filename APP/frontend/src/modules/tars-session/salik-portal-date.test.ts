import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizePortalDateText,
  parseSalikPortalInstant,
  salikPortalDeadlineSoon,
} from "./salik-portal-date.ts";

test("normalizePortalDateText converts Arabic digits", () => {
  assert.equal(normalizePortalDateText("٢٥ ديسمبر ٢٠٢٤"), "25 ديسمبر 2024");
});

test("parseSalikPortalInstant handles ISO and Dubai wall times", () => {
  const iso = parseSalikPortalInstant("2026-12-21T07:59:59.000Z");
  assert.ok(iso);
  const noon = parseSalikPortalInstant("21 ديسمبر 2026 12:00:00 م");
  assert.ok(noon);
  const midnight = parseSalikPortalInstant("21 ديسمبر 2026 12:00:00 ص");
  assert.ok(midnight);
  assert.ok(noon! > midnight!);
  const dateOnly = parseSalikPortalInstant("21 ديسمبر 2026");
  assert.ok(dateOnly);
});

test("parseSalikPortalInstant rejects malformed portal strings", () => {
  assert.equal(parseSalikPortalInstant(""), null);
  assert.equal(parseSalikPortalInstant("not-a-date"), null);
  assert.equal(parseSalikPortalInstant("32 فبراير 2025"), null);
});

test("salikPortalDeadlineSoon uses parsed Arabic deadlines", () => {
  const now = Date.parse("2026-12-20T12:00:00.000Z");
  const soon = "21 ديسمبر 2026 07:59:59 م";
  assert.equal(salikPortalDeadlineSoon(soon, now), true);
  const later = "29 ديسمبر 2026 07:59:59 م";
  assert.equal(salikPortalDeadlineSoon(later, now), false);
  assert.equal(salikPortalDeadlineSoon("2026-12-21T07:59:59.000Z", now), true);
});