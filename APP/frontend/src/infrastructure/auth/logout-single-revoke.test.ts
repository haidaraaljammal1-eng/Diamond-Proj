import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

describe("voluntary logout revokes once", () => {
  it("does not revoke from the Auth.js sign-out event", () => {
    const authSource = readFileSync(new URL("../../auth.ts", import.meta.url), "utf8");
    assert.equal(authSource.includes("revokeBackendSession"), false);
    assert.equal(authSource.includes("events:"), false);
  });

  it("calls revokeBackendSession only from the pre-signOut gate", () => {
    const logoutSource = readFileSync(
      new URL("./force-staff-logout.ts", import.meta.url),
      "utf8",
    );
    const callSites = logoutSource.match(/revokeBackendSession/g) ?? [];
    assert.equal(callSites.length, 2);
    assert.match(logoutSource, /logoutInFlight/);
    assert.match(
      logoutSource,
      /await \(deps\.revoke \?\? revokeBackendSession\)\(deps\.accessToken\)\.catch/,
    );
    assert.match(logoutSource, /await deps\.signOut\(\)/);
  });
});
