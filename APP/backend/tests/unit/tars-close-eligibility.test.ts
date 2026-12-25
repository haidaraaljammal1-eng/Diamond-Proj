import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluateTarsCloseEligibility } from "src/modules/integrations/tars/tars-close-eligibility";

test("external agreement status derives from RETURN success only", () => {
  const open = evaluateTarsCloseEligibility({
    portalEnabled: true,
    portalConfigured: true,
    carInId: "in-1",
    externalRentalDid: "did-1",
    manualTarsReference: null,
    returnRentalStatus: "NOT_STARTED",
    createRentalStatus: "SUCCEEDED",
    returnInFlight: false,
    returnUncertain: false,
  });
  assert.equal(open.externalAgreementStatus, "UNKNOWN");
  assert.equal(open.eligible, true);

  const closed = evaluateTarsCloseEligibility({
    portalEnabled: true,
    portalConfigured: true,
    carInId: "in-1",
    externalRentalDid: "did-1",
    manualTarsReference: null,
    returnRentalStatus: "SUCCEEDED",
    createRentalStatus: "SUCCEEDED",
    returnInFlight: false,
    returnUncertain: false,
  });
  assert.equal(closed.externalAgreementStatus, "CLOSED");
  assert.ok(closed.reasons.includes("ALREADY_CLOSED"));
});

test("manual linked agreement may close when DID is present without CREATE success", () => {
  const manual = evaluateTarsCloseEligibility({
    portalEnabled: true,
    portalConfigured: true,
    carInId: "in-1",
    externalRentalDid: "did-manual",
    manualTarsReference: "TARS-REF-9",
    returnRentalStatus: "NOT_STARTED",
    createRentalStatus: "NOT_STARTED",
    returnInFlight: false,
    returnUncertain: false,
  });
  assert.equal(manual.eligible, true);
});