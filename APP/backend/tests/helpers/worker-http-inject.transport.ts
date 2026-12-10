import type { FastifyInstance } from "fastify";
import { createHttpWorkerTransport } from "src/tars-worker/transport/http.transport";
import type { TarsWorkerTransport } from "src/tars-worker/transport/transport";

/** Integration tests: exercise worker HTTP paths via inject (no TCP), same as remote fetch. */
export function createInjectHttpWorkerTransport(
  app: FastifyInstance,
  apiKey: string,
): TarsWorkerTransport {
  const remote = createHttpWorkerTransport();
  const baseHeaders = {
    authorization: `Bearer ${apiKey}`,
    "content-type": "application/json",
  };

  async function call(
    path: string,
    init: { method: string; body?: string; idempotencyKey?: string },
  ): Promise<{ ok: boolean; body: unknown }> {
    const headers = { ...baseHeaders } as Record<string, string>;
    if (init.idempotencyKey) headers["idempotency-key"] = init.idempotencyKey;
    const res = await app.inject({
      method: init.method as "GET" | "POST" | "PUT" | "PATCH",
      url: `/api/v1/tars-worker${path}`,
      headers,
      payload: init.body ? JSON.parse(init.body) : undefined,
    });
    let body: unknown = null;
    try {
      body = res.body ? JSON.parse(res.body) : null;
    } catch {
      body = res.body;
    }
    return { ok: res.statusCode >= 200 && res.statusCode < 300, body };
  }

  const transport: TarsWorkerTransport = {
    ...remote,
    claim: async (workerId) => {
      const res = await call("/claim", {
        method: "POST",
        body: JSON.stringify({ workerId }),
        idempotencyKey: `claim:${workerId}:${Date.now()}`,
      });
      if (!res.ok) return { job: null };
      return {
        job: (res.body as { data?: { job?: unknown } })?.data?.job as import("@prisma/client").TarsPortalJob | null,
      };
    },
    heartbeat: async (jobId, workerId) => {
      const res = await call("/heartbeat", {
        method: "POST",
        body: JSON.stringify({ jobId, workerId }),
      });
      return Boolean((res.body as { data?: { ok?: boolean } })?.data?.ok);
    },
    complete: async (input) => {
      const res = await call("/complete", {
        method: "POST",
        body: JSON.stringify(input),
        idempotencyKey: `complete:${input.jobId}:${input.attempt}`,
      });
      return Boolean((res.body as { data?: { ok?: boolean } })?.data?.ok);
    },
    fail: async (input) => {
      const res = await call("/fail", {
        method: "POST",
        body: JSON.stringify(input),
        idempotencyKey: `fail:${input.jobId}:${input.attempt}`,
      });
      return Boolean((res.body as { data?: { ok?: boolean } })?.data?.ok);
    },
    uploadEvidence: async (input) => {
      await call("/evidence", {
        method: "POST",
        body: JSON.stringify(input),
        idempotencyKey: `evidence:${input.evidenceKey}`,
      });
    },
  };
  return transport;
}