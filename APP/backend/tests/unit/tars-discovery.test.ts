import test from "node:test";
import assert from "node:assert/strict";
import { calendarDate, dubaiFields, uploadFile } from "src/tars-worker/field-adapters";
import { fixtureProfile } from "src/tars-worker/portal-profile";
import {
  hashBytes,
  unpackDocument,
  verifyFile,
  MAX_BYTES,
} from "src/modules/integrations/tars/portal-document";
import {
  liveCapability,
  reconcileAgreement,
  reconcileClosure,
  lookupAgreement,
  didFromPortalHref,
  realMutationPermitted,
  realReadPermitted,
  portalConfirmationReady,
} from "src/modules/integrations/tars/uae-policy";
import { officeAllows } from "src/tars-worker/windows-acceptance";
import type { TarsPortalJobKind } from "@prisma/client";
import {
  uaeMobile,
  createRentalMissingFields,
} from "src/modules/integrations/tars/tars-create-rental.payload";
import { typedPayload } from "tests/fixtures/uae-create";
test("Dubai midnight, calendar boundaries and noon", () => {
  assert.deepEqual(dubaiFields("2026-12-31T20:00:00Z"), { date: "2027-01-01", time: "00:00" });
  assert.equal(dubaiFields("2026-12-31T20:01:00Z", "12").time, "12:01 AM");
  assert.equal(dubaiFields("2026-06-05T08:30:00Z", "12").time, "12:30 PM");
  assert.equal(calendarDate("2028-02-29"), "2028-02-29");
  assert.throws(() => calendarDate("2026-02-29"));
  assert.throws(() => dubaiFields("2026-06-05T08:00"));
});
test("missing mapping, driver and unsupported fuel do not silently default", () => {
  for (const [key, val] of Object.entries({
    employeeTarsName: null,
    additionalDriver: { name: "A" },
    fuelOutEighths: 9,
  })) {
    assert.ok(createRentalMissingFields(typedPayload({ [key]: val })).includes(key));
  }
});
test("reject corrupt, truncated, substituted and oversize transfers, wipe interrupted upload", async () => {
  const bytes = Buffer.from("%PDF-1.7\nSynthetic\n%%EOF");
  const file = {
    jobId: "j",
    contractId: "c",
    slot: "contract" as const,
    mime: "application/pdf",
    size: bytes.length,
    sha256: hashBytes(bytes),
    content: bytes.toString("base64"),
  };
  const allow = [file.mime];
  assert.deepEqual(unpackDocument(file, file, allow), bytes);
  for (const patch of [
    { content: file.content.slice(0, -4) },
    { sha256: "" },
    { jobId: "x" },
    { contractId: "x" },
    { mime: "image/png" },
  ])
    assert.throws(() => unpackDocument({ ...file, ...patch }, file, allow));
  assert.throws(() => verifyFile(Buffer.alloc(MAX_BYTES + 1), file.mime));
  let held: Buffer | undefined;
  const field = {
    async setInputFiles(input: { buffer: Buffer }) {
      if (Array.isArray(input)) return;
      held = input.buffer;
      throw Error("interrupt");
    },
  };
  await assert.rejects(
    uploadFile(field as never, {} as never, { count: async () => 0 } as never, file, file, allow),
    /interrupt/,
  );
  assert.ok(held?.every((v) => v === 0));
});
test("no profile grants live execution and lookup cannot initiate traffic", async () => {
  const scope = { company: 1, portal: "TARS", device: "local", origin: "https://example.invalid" };
  const grant = {
    ...scope,
    operations: ["LOOKUP_AGREEMENT", "CREATE_RENTAL"],
    expires: Date.now() + 60000,
    profileHash: "unverified",
    allowDeclaration: true,
  };
  for (const mode of ["DEMO", "DISCOVERY", "LIVE_READ_ONLY", "LIVE"])
    assert.equal(liveCapability(mode, { ...scope, kind: "CREATE_RENTAL" }, grant), false);
  assert.equal(fixtureProfile(scope.origin), null);
  await assert.rejects(
    lookupAgreement("LIVE", scope, "A1", grant, async () => []),
    /NOT_AUTHORIZED/,
  );
  const m = { company: 1, agreement: "A1", did: "did", receipt: "ref", active: true };
  assert.equal(reconcileAgreement(1, "A1", [m]).status, "CONFIRMED");
  for (const rows of [
    [],
    [m, m],
    [{ ...m, agreement: "A10" }],
    [{ ...m, company: 2 }],
    [{ ...m, active: false }],
  ])
    assert.equal(reconcileAgreement(1, "A1", rows).status, "UNKNOWN_OUTCOME");
});

test("read-only acceptance is explicit and mutations stay denied", () => {
  const scope = { company: 1, portal: "TARS", device: "local", origin: "https://tars.rta.ae" };
  const read = {
    ...scope,
    operations: ["LOOKUP_AGREEMENT", "LOGIN", "CREATE_RENTAL"],
    expires: Date.now() + 60000,
    profileHash: "unverified",
    allowDeclaration: false,
    purpose: "READ_ONLY_ACCEPTANCE" as const,
  };
  assert.equal(liveCapability("LIVE_READ_ONLY", { ...scope, kind: "LOOKUP_AGREEMENT" }, read), true);
  assert.equal(liveCapability("LIVE_READ_ONLY", { ...scope, kind: "CREATE_RENTAL" }, read), false);
  assert.equal(liveCapability("LIVE", { ...scope, kind: "LOOKUP_AGREEMENT" }, read), false);
  assert.equal(realMutationPermitted(1, "local", "CREATE_RENTAL", { acceptance: { ...read, purpose: "MUTATION_ACCEPTANCE" } }), false);
  assert.equal(realReadPermitted(1, "local", "LOGIN", read), true);
  assert.equal(realReadPermitted(1, "local", "CREATE_RENTAL", read), false);
  assert.equal(realReadPermitted(2, "local", "LOGIN", read), false);
  assert.equal(
    officeAllows(
      {
        companyId: 1,
        kind: "LOGIN" as TarsPortalJobKind,
        dedupeKey: "uae-accept:grant:LOGIN:1",
        payload: { grant: read },
      },
      { device: "local", company: 1 },
    ),
    "read",
  );
  assert.equal(
    officeAllows(
      {
        companyId: 1,
        kind: "LOOKUP_AGREEMENT" as TarsPortalJobKind,
        dedupeKey: "uae-accept:grant:LOOKUP:1",
        payload: { grant: read },
      },
      { device: "local", company: 1 },
    ),
    "read",
  );
  assert.equal(
    officeAllows(
      {
        companyId: 1,
        kind: "CREATE_RENTAL" as TarsPortalJobKind,
        dedupeKey: "uae-accept:grant:CREATE:1",
        payload: { grant: read },
      },
      { device: "local", company: 1 },
    ),
    "deny",
  );
  assert.equal(
    officeAllows(
      {
        companyId: 1,
        kind: "LOGIN" as TarsPortalJobKind,
        dedupeKey: "uae-demo:1",
        payload: { grant: read },
      },
      { device: "local", company: 1 },
    ),
    "deny",
  );
  assert.equal(portalConfirmationReady(), false);
});

test("agreement identity keeps leading zeros and rejects a constructed DID", () => {
  const row = {
    company: 1,
    agreement: "00123",
    did: "opaque-did",
    receipt: "ref",
    active: true,
  };
  assert.equal(reconcileAgreement(1, "00123", [row]).status, "CONFIRMED");
  assert.equal(reconcileAgreement(1, "123", [row]).status, "UNKNOWN_OUTCOME");
  assert.equal(reconcileAgreement(1, "00123", [{ ...row, did: "00123" }]).status, "UNKNOWN_OUTCOME");
  assert.equal(
    reconcileClosure(1, "00123", "A 12345", [{ ...row, plate: "A 12345", active: true }]).status,
    "UNKNOWN_OUTCOME",
  );
  assert.equal(
    reconcileClosure(1, "00123", "A 12345", [{ ...row, plate: "A 12345", active: false }]).status,
    "CONFIRMED",
  );
  assert.equal(didFromPortalHref("/apps/business/en/rentals/B2C:opaque%3A1"), "opaque:1");
  assert.equal(didFromPortalHref("/apps/business/en/rentals/new"), null);
});

test("supported UAE prefixes leave national digits intact; other prefixes stay blocked", () => {
  for (const prefix of ["+971", "00971", "971", "0", ""])
    assert.equal(uaeMobile(prefix + "500000000"), "500000000");
  for (const bad of ["+44500000000", "004455", "5000000x0"]) assert.equal(uaeMobile(bad), null);
});
