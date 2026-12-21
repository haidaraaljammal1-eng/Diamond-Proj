import { before, describe, it } from "node:test";
import assert from "node:assert/strict";

type CorsModule = typeof import("src/lib/http/cors-origin");

describe("cors-origin", () => {
  let cors!: CorsModule;

  before(async () => {
    // src/config/env parses once; pin the allow-list before it loads so local .env
    // files and inherited shell variables cannot change the outcome.
    process.env.NODE_ENV = "test";
    process.env.CORS_ORIGINS = "http://localhost:3100";
    cors = await import("src/lib/http/cors-origin");
  });

  it("allows configured frontend origin and emits credentialed CORS headers", () => {
    const origin = "http://localhost:3100";
    assert.equal(cors.isCorsOriginAllowed(origin), true);
    const headers = cors.corsHeadersForOrigin(origin);
    assert.equal(headers["Access-Control-Allow-Origin"], origin);
    assert.equal(headers["Access-Control-Allow-Credentials"], "true");
    assert.equal(headers.Vary, "Origin");
  });

  it("does not emit permissive CORS for disallowed origins", () => {
    const origin = "http://evil.example.test";
    assert.equal(cors.isCorsOriginAllowed(origin), false);
    assert.deepEqual(cors.corsHeadersForOrigin(origin), {});
  });

  it("omits CORS headers when Origin is absent", () => {
    assert.deepEqual(cors.corsHeadersForOrigin(undefined), {});
  });
});
