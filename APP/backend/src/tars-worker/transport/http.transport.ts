import { env } from "src/config/env";
import type {
  TarsWorkerTransport,
  WorkerCompleteInput,
  WorkerFailInput,
} from "src/tars-worker/transport/transport";

function baseUrl(): string {
  const url = env.TARS_WORKER_API_URL?.trim();
  if (!url) throw new Error("TARS_WORKER_API_URL is required for http transport");
  return url.replace(/\/+$/, "");
}

function authHeaders(): Record<string, string> {
  const key = env.TARS_WORKER_API_KEY?.trim();
  if (!key) throw new Error("TARS_WORKER_API_KEY is required for http transport");
  return { authorization: `Bearer ${key}`, "content-type": "application/json" };
}

async function fetchJson(
  path: string,
  init: RequestInit & { idempotencyKey?: string },
): Promise<{ ok: boolean; status: number; body: unknown }> {
  const headers = { ...authHeaders(), ...(init.headers as Record<string, string>) };
  if (init.idempotencyKey) headers["idempotency-key"] = init.idempotencyKey;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);
  try {
    const res = await fetch(`${baseUrl()}${path}`, { ...init, headers, signal: controller.signal });
    const text = await res.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = text;
    }
    return { ok: res.ok, status: res.status, body };
  } catch {
    return { ok: false, status: 0, body: null };
  } finally {
    clearTimeout(timeout);
  }
}

export function createHttpWorkerTransport(): TarsWorkerTransport {
  return {
    claim: async (workerId) => {
      const res = await fetchJson("/claim", {
        method: "POST",
        body: JSON.stringify({ workerId }),
        idempotencyKey: `claim:${workerId}:${Date.now()}`,
      });
      if (!res.ok) return { job: null };
      const data = res.body as { data?: { job?: unknown } };
      return { job: (data?.data?.job ?? null) as import("@prisma/client").TarsPortalJob | null };
    },
    heartbeat: async (jobId, workerId) => {
      const res = await fetchJson("/heartbeat", {
        method: "POST",
        body: JSON.stringify({ jobId, workerId }),
      });
      return Boolean((res.body as { data?: { ok?: boolean } })?.data?.ok);
    },
    complete: async (input: WorkerCompleteInput) => {
      const res = await fetchJson("/complete", {
        method: "POST",
        body: JSON.stringify(input),
        idempotencyKey: `complete:${input.jobId}:${input.attempt}`,
      });
      return Boolean((res.body as { data?: { ok?: boolean } })?.data?.ok);
    },
    fail: async (input: WorkerFailInput) => {
      const res = await fetchJson("/fail", {
        method: "POST",
        body: JSON.stringify(input),
        idempotencyKey: `fail:${input.jobId}:${input.attempt}`,
      });
      return Boolean((res.body as { data?: { ok?: boolean } })?.data?.ok);
    },
    getAccountSecrets: async (companyId, portal, workerId) => {
      const q = new URLSearchParams({
        companyId: String(companyId),
        portal,
        workerId,
      });
      const res = await fetchJson(`/account-secrets?${q.toString()}`, {
        method: "GET",
      });
      const data = res.body as { data?: { username?: string; password?: string } };
      if (!data?.data?.username || !data?.data?.password) return null;
      return { username: data.data.username, password: data.data.password };
    },
    getSession: async (companyId, portal, workerId) => {
      const q = new URLSearchParams({
        companyId: String(companyId),
        portal,
        workerId,
      });
      const res = await fetchJson(`/session?${q.toString()}`, { method: "GET" });
      return (res.body as { data?: { storageStateJson?: string | null } })?.data?.storageStateJson ?? null;
    },
    putSession: async (companyId, portal, storageStateJson, workerId) => {
      await fetchJson("/session", {
        method: "PUT",
        body: JSON.stringify({ companyId, portal, storageStateJson, workerId }),
        idempotencyKey: `session:${companyId}:${portal}`,
      });
    },
    runFinesCycle: async () => {
      await fetchJson("/fines-cycle", {
        method: "POST",
        body: JSON.stringify({}),
        idempotencyKey: `fines-cycle:${Date.now()}`,
      });
    },
    runLifecycleCycle: async () => {
      await fetchJson("/lifecycle-cycle", {
        method: "POST",
        body: JSON.stringify({}),
        idempotencyKey: `lifecycle-cycle:${Date.now()}`,
      });
    },
  };
}