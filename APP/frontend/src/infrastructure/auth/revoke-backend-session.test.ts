import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  LogoutBackendError,
  revokeBackendSession,
} from "./revoke-backend-session.ts";

describe("revokeBackendSession", () => {
  it("posts logout with no JSON content type and no body", async () => {
    let seenUrl = "";
    let seenInit: RequestInit | undefined;
    const fetchImpl: typeof fetch = async (input, init) => {
      seenUrl = String(input);
      seenInit = init;
      return new Response(JSON.stringify({ data: { message: "Logged out" } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    await revokeBackendSession("probe-access", fetchImpl, "http://backend.test");

    const headers = new Headers(seenInit?.headers);
    assert.equal(seenUrl, "http://backend.test/auth/logout");
    assert.equal(seenInit?.method, "POST");
    assert.equal(seenInit?.body, undefined);
    assert.equal(headers.has("content-type"), false);
    assert.equal(headers.get("accept"), "application/json");
    assert.equal(headers.get("authorization"), "Bearer probe-access");
  });

  it("rejects a failed logout instead of treating it as success", async () => {
    const fetchImpl: typeof fetch = async () =>
      new Response(JSON.stringify({ error: { code: "VALIDATION_ERROR" } }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });

    await assert.rejects(
      () => revokeBackendSession("probe-access", fetchImpl, "http://backend.test"),
      (error: unknown) =>
        error instanceof LogoutBackendError &&
        error.code === "VALIDATION_ERROR" &&
        error.status === 400,
    );
  });
});
