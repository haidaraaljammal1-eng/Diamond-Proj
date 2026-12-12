import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHttpWorkerTransport } from "src/tars-worker/transport/http.transport";

const originalFetch = globalThis.fetch;

function stubFetch(handler: (url: string, init?: RequestInit) => Promise<Response>) {
  globalThis.fetch = handler as typeof fetch;
}

before(() => {
  process.env.TARS_WORKER_API_URL = "https://worker-api.example.com/api/v1/tars-worker";
  process.env.TARS_WORKER_API_KEY = "test-worker-api-key";
});

after(() => {
  globalThis.fetch = originalFetch;
});

test("recordSubmissionIntent resolves on a positive acknowledgement", async () => {
  stubFetch(async () =>
    new Response(JSON.stringify({ data: { ok: true } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
  );
  const transport = createHttpWorkerTransport();
  await transport.recordSubmissionIntent?.("job-1", "worker-1", {
    phase: "CREATE",
    contractNumber: "C-1",
  });
});

test("recordSubmissionIntent fails closed on a negative acknowledgement", async () => {
  stubFetch(async () =>
    new Response(JSON.stringify({ data: { ok: false } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
  );
  const transport = createHttpWorkerTransport();
  await assert.rejects(
    () =>
      transport.recordSubmissionIntent?.("job-1", "worker-1", { phase: "CREATE" }),
    /not acknowledged/,
  );
});

test("recordSubmissionIntent fails closed on HTTP errors and network failure", async () => {
  const transport = createHttpWorkerTransport();

  stubFetch(async () => new Response("boom", { status: 500 }));
  await assert.rejects(
    () =>
      transport.recordSubmissionIntent?.("job-1", "worker-1", { phase: "UPDATE" }),
    /not acknowledged/,
  );

  stubFetch(async () => {
    throw new Error("socket hangup");
  });
  await assert.rejects(
    () =>
      transport.recordSubmissionIntent?.("job-1", "worker-1", { phase: "UPDATE" }),
    /not acknowledged/,
  );
});
