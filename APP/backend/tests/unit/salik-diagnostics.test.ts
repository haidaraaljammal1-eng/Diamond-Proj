import { test } from "node:test";
import assert from "node:assert/strict";
import { sanitizeDiagnostics } from "../../src/modules/integrations/tars-portal/salik/diagnostics";

test("sanitizeDiagnostics drops unknown codes and limits count", () => {
  const rows = sanitizeDiagnostics([
    { feed: "pending", stage: "extract", errorCode: "BAD_MONEY" },
    { feed: "pending", stage: "extract", errorCode: "not-a-real-code" },
    { feed: "trips", stage: "decode", errorCode: "COUNT_MISMATCH", exportDecoded: true },
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0]?.errorCode, "BAD_MONEY");
  assert.equal(rows[1]?.errorCode, "COUNT_MISMATCH");
});