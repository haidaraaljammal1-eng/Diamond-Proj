import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { portalLocator } from "src/tars-worker/portal-locator";
import {
  fixtureProfile,
  realTarsProfile,
  rentalClosePath,
  resolvePortalProfile,
} from "src/tars-worker/portal-profile";
import { vehicleReturnConfirmedUndamaged } from "src/tars-worker/flows/close-contract.real";
import { TARS_REAL_PORTAL_ORIGIN } from "src/tars-worker/selectors/tars-real.registry";
import { planRealUpdate } from "src/tars-worker/flows/update-rental.real";
import { loadTarsSelectors } from "src/tars-worker/selectors/load";

test("synthetic profile remains loopback-only", () => {
  assert.equal(fixtureProfile("http://127.0.0.1:18787/")?.kind, "synthetic");
  assert.equal(fixtureProfile("https://tars.rta.ae"), null);
});

test("real profile resolves for trusted TARS origin when selectors are configured", () => {
  const prior = process.env.TARS_PORTAL_SELECTORS_FILE;
  delete process.env.TARS_PORTAL_SELECTORS_FILE;
  try {
    assert.equal(realTarsProfile(TARS_REAL_PORTAL_ORIGIN)?.kind, "real");
    assert.equal(resolvePortalProfile("http://127.0.0.1:18787/")?.kind, "synthetic");
  } finally {
    if (prior) process.env.TARS_PORTAL_SELECTORS_FILE = prior;
  }
});

test("close route preserves opaque DID structure", () => {
  const did = "opaque-did-segment-with-colons:abc:def:123";
  assert.equal(
    rentalClosePath(did),
    "/apps/business/en/rentals/B2C:" + encodeURIComponent(did) + "/close",
  );
});

test("damage gate defaults to manual completion", () => {
  assert.equal(vehicleReturnConfirmedUndamaged({}), false);
  assert.equal(vehicleReturnConfirmedUndamaged({ vehicleUndamaged: true }), true);
  assert.equal(vehicleReturnConfirmedUndamaged({ damageIn: [{ zone: "hood" }] }), false);
});

test("observed login fixture contains the staff OTP controls and no renter challenge", () => {
  const html = readFileSync(
    path.join(__dirname, "../fixtures/tars-login-observed.html"),
    "utf8",
  );
  for (const label of [
    "Enter your username",
    "Enter your password",
    "Send OTP to mobile number",
    "Send OTP",
    "Enter OTP here",
    "Verify",
    "Resend OTP",
  ])
    assert.match(html, new RegExp(label));
  assert.doesNotMatch(html, /renter/i);
  const recovery = readFileSync(
    path.join(__dirname, "../../src/tars-worker/flows/session-recovery.ts"),
    "utf8",
  );
  assert.equal(recovery.includes("otpResend"), false);
});

test("real update writes only changed contract fields and rejects an unresolved amount", () => {
  const prior = process.env.TARS_PORTAL_SELECTORS_FILE;
  delete process.env.TARS_PORTAL_SELECTORS_FILE;
  try {
    const selectors = loadTarsSelectors();
    assert.deepEqual(planRealUpdate({ expectedReturnDate: "2026-12-20" }, selectors), [
      {
        key: "expectedReturnDate",
        selectorKey: "createExpectedReturnDate",
        value: "2026-12-20",
      },
    ]);
    assert.throws(() => planRealUpdate({ amount: "10" }, selectors), /SELECTOR_NOT_CONFIGURED/);
  } finally {
    if (prior) process.env.TARS_PORTAL_SELECTORS_FILE = prior;
  }
});

test("portalLocator supports role and placeholder recipes", () => {
  const calls: string[] = [];
  const page = {
    getByRole(role: string, opts: { name: string; exact?: boolean }) {
      calls.push("role:" + role + ":" + opts.name + ":" + String(opts.exact));
      return { tag: "role" };
    },
    getByPlaceholder(name: string) {
      calls.push("placeholder:" + name);
      return { tag: "placeholder" };
    },
    locator(sel: string) {
      calls.push("css:" + sel);
      return { tag: "css" };
    },
    getByText() {
      return { tag: "text" };
    },
    getByTestId() {
      return { tag: "testid" };
    },
  };
  portalLocator(page as never, "role:button|Login|exact");
  portalLocator(page as never, "placeholder:Enter your password");
  portalLocator(page as never, "#passport");
  assert.match(calls[0], /role:button:Login:true/);
  assert.equal(calls[1], "placeholder:Enter your password");
  assert.equal(calls[2], "css:#passport");
});