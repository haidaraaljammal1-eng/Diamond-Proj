import { test } from "node:test";
import assert from "node:assert/strict";
import {
  portalMutationOutcomeAfterSubmit,
  readPortalSubmissionIntent,
} from "src/modules/integrations/tars-portal/portal-external-mutation";
import { classifyPortalJobError } from "src/tars-worker/retry";
import { attributeCustodyWindows } from "src/modules/road-liabilities/matching/contract-attribution.service";

test("submission intent makes a lost response UNKNOWN_OUTCOME and non-retryable", () => {
  const job = {
    payload: {
      submissionIntent: {
        phase: "CANCEL",
        recordedAt: "2026-12-11T00:00:00.000Z",
        contractNumber: "C-1",
      },
    },
  };
  assert.equal(readPortalSubmissionIntent(job as never)?.phase, "CANCEL");
  assert.equal(portalMutationOutcomeAfterSubmit(job as never), "UNKNOWN_OUTCOME");
  assert.equal(classifyPortalJobError("UNKNOWN_OUTCOME"), "terminal");
});

test("historical and overlapping custody windows", () => {
  const historical = attributeCustodyWindows(
    [
      {
        contractId: "old",
        carOutAt: new Date("2026-01-01T00:00:00Z"),
        carInAt: new Date("2026-01-10T00:00:00Z"),
      },
      {
        contractId: "open",
        carOutAt: new Date("2026-02-01T00:00:00Z"),
        carInAt: null,
      },
    ],
    new Date("2026-01-05T00:00:00Z"),
  );
  assert.equal(historical.status, "MATCHED");
  if (historical.status === "MATCHED") assert.equal(historical.contractId, "old");

  const overlap = attributeCustodyWindows(
    [
      {
        contractId: "a",
        carOutAt: new Date("2026-03-01T00:00:00Z"),
        carInAt: new Date("2026-03-20T00:00:00Z"),
      },
      {
        contractId: "b",
        carOutAt: new Date("2026-03-05T00:00:00Z"),
        carInAt: new Date("2026-03-12T00:00:00Z"),
      },
    ],
    new Date("2026-03-06T00:00:00Z"),
  );
  assert.equal(overlap.status, "AMBIGUOUS");
});