import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { useTarsSessionStore } from "./tars-session.store.ts";

describe("tars session store", () => {
  it("prefers WAITING_OTP for banner actionable session", () => {
    useTarsSessionStore.setState({
      sessions: [
        {
          companyId: 1,
          companyCode: "UNIQUE",
          companyName: "Unique",
          portal: "TARS",
          sessionStatus: "LOGGED_OUT",
          sessionExpiresAt: null,
          lastLoginAt: null,
          lastFailureCode: null,
          enabled: true,
          dryRun: false,
          credentialsConfigured: true,
          loginUsername: "u",
          passwordHint: "***",
          loginOtpExpiresAt: null,
          activeLoginJobId: null,
        },
        {
          companyId: 2,
          companyCode: "ELITE",
          companyName: "Elite",
          portal: "TARS",
          sessionStatus: "WAITING_OTP",
          sessionExpiresAt: null,
          lastLoginAt: null,
          lastFailureCode: null,
          enabled: true,
          dryRun: false,
          credentialsConfigured: true,
          loginUsername: "u",
          passwordHint: "***",
          loginOtpExpiresAt: new Date(Date.now() + 60_000).toISOString(),
          activeLoginJobId: "job",
        },
      ],
    });
    const row = useTarsSessionStore.getState().findActionable();
    assert.equal(row?.companyId, 2);
    assert.equal(row?.sessionStatus, "WAITING_OTP");
  });
});