import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildCancelRentalJobPayload,
  isStaffAuthorizedTarsCancel,
} from "src/modules/integrations/tars/tars-cancel-rental.payload";
import { portalConfirmationReady } from "src/modules/integrations/tars/uae-policy";

test("local delete cancel payload never authorizes staff cancel", () => {
  const payload = buildCancelRentalJobPayload({
    companyId: 1,
    contractId: "11111111-1111-4111-8111-111111111111",
    contractNumber: "C-1",
    externalRentalDid: "did-1",
    reason: "PENDING_RENTAL_DELETE",
  });
  assert.equal(isStaffAuthorizedTarsCancel(payload), false);
  assert.equal(isStaffAuthorizedTarsCancel({}), false);
  assert.equal(isStaffAuthorizedTarsCancel({ staffAuthorizedCancel: true }), true);
});

test("live portal confirmation remains unavailable", () => {
  assert.equal(portalConfirmationReady(), false);
});
