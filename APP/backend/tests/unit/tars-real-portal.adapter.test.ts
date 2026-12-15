import assert from "node:assert/strict";
import test from "node:test";
import { portalLocator } from "src/tars-worker/portal-locator";
import {
  fixtureProfile,
  realTarsProfile,
  rentalClosePath,
  resolvePortalProfile,
} from "src/tars-worker/portal-profile";
import { vehicleReturnConfirmedUndamaged } from "src/tars-worker/flows/close-contract.real";
import { TARS_REAL_PORTAL_ORIGIN } from "src/tars-worker/selectors/tars-real.registry";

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