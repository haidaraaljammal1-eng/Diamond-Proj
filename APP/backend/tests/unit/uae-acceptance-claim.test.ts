import { test } from "node:test";
import assert from "node:assert/strict";
import { validateAcceptanceJobForClaim } from "src/modules/integrations/tars/uae-acceptance-claim";

test("validateAcceptanceJobForClaim rejects mismatched device", async () => {
  const grantId = "11111111-1111-4111-8111-111111111111";
  const deviceA = "22222222-2222-4222-8222-222222222222";
  const deviceB = "33333333-3333-4333-8333-333333333333";
  const prisma = {
    tarsUaeAcceptanceGrant: {
      findUnique: async () => ({
        companyId: 1,
        deviceId: deviceA,
        purpose: "READ_ONLY_ACCEPTANCE",
        revokedAt: null,
        expiresAt: new Date(Date.now() + 60000),
        operations: ["LOOKUP_AGREEMENT"],
      }),
    },
  };
  const ok = await validateAcceptanceJobForClaim(
    prisma,
    {
      companyId: 1,
      kind: "LOOKUP_AGREEMENT",
      dedupeKey: "uae-accept:" + grantId + ":x",
      payload: { acceptanceGrantId: grantId },
    },
    deviceB,
  );
  assert.equal(ok, false);
});