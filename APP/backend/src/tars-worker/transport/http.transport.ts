import { env } from "src/config/env";
import type {
  TarsWorkerTransport,
  WorkerCompleteInput,
  WorkerFailInput,
} from "src/tars-worker/transport/transport";

function baseUrl(): string {
  const url = (process.env.TARS_WORKER_API_URL ?? env.TARS_WORKER_API_URL)?.trim();
  if (!url) throw new Error("TARS_WORKER_API_URL is required for http transport");
  const parsed = new URL(url);
  if (parsed.username || parsed.password || parsed.search || parsed.hash ||
      (parsed.protocol !== "https:" && !(parsed.protocol === "http:" &&
        ["127.0.0.1","localhost","[::1]"].includes(parsed.hostname)))) throw new Error("Unsafe worker URL");
  return url.replace(/\/+$/, "");
}

let credential: string | undefined;
export function setServiceCredential(key:string){credential=key}
function authHeaders(): Record<string, string> {
  const key = (credential ?? process.env.TARS_WORKER_API_KEY ?? env.TARS_WORKER_API_KEY)?.trim();
  if (!key) throw new Error("TARS_WORKER_API_KEY is required for http transport");
  return { authorization: `Bearer ${key}`, "content-type": "application/json" };
}

export async function fetchJson(
  path: string,
  init: RequestInit & { idempotencyKey?: string },
): Promise<{ ok: boolean; status: number; body: unknown }> {
  const headers: Record<string,string> = { ...authHeaders(), ...(init.headers as Record<string, string>) };
  if (process.env.DIAMOND_INSTANCE) headers["x-diamond-instance"] = process.env.DIAMOND_INSTANCE;
  if (init.idempotencyKey) headers["idempotency-key"] = init.idempotencyKey;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);
  try {
    const res = await fetch(`${baseUrl()}${path}`, { ...init, redirect: "error", headers, signal: controller.signal });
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
      return res.ok && Boolean((res.body as { data?: { ok?: boolean } })?.data?.ok);
    },
    complete: async (input: WorkerCompleteInput) => {
      const res = await fetchJson("/complete", {
        method: "POST",
        body: JSON.stringify(input),
        idempotencyKey: `complete:${input.jobId}:${input.attempt}`,
      });
      return res.ok && Boolean((res.body as { data?: { ok?: boolean } })?.data?.ok);
    },
    fail: async (input: WorkerFailInput) => {
      const res = await fetchJson("/fail", {
        method: "POST",
        body: JSON.stringify(input),
        idempotencyKey: `fail:${input.jobId}:${input.attempt}`,
      });
      return res.ok && Boolean((res.body as { data?: { ok?: boolean } })?.data?.ok);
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
    scheduleEgressChecks: async () => {
      await fetchJson("/egress-schedule", {
        method: "POST",
        body: JSON.stringify({}),
        idempotencyKey: `egress-schedule:${Date.now()}`,
      });
    },
    recordSubmissionIntent: async (jobId, workerId, input) => {
      const res = await fetchJson("/submission-intent", {
        method: "POST",
        body: JSON.stringify({ jobId, workerId, ...input }),
        idempotencyKey: `submission-intent:${jobId}:${input.phase}`,
      });
      // Fail closed: without a durable, acknowledged intent the external
      // mutation must not proceed (a lost submit would be unrecoverable).
      const acked =
        res.ok && (res.body as { data?: { ok?: boolean } } | null)?.data?.ok === true;
      if (!acked) {
        throw new Error(
          `submission intent not acknowledged (status ${res.status}); blocking external mutation`,
        );
      }
    },
    uploadEvidence: async (input) => {
      await fetchJson("/evidence", {
        method: "POST",
        body: JSON.stringify(input),
        idempotencyKey: `evidence:${input.evidenceKey}`,
      });
    },
    getPortalAccount: async (companyId, portal, workerId) => {
      const q = new URLSearchParams({
        companyId: String(companyId),
        portal,
        workerId,
      });
      const res = await fetchJson(`/portal-account?${q.toString()}`, { method: "GET" });
      return (res.body as { data?: import("src/tars-worker/transport/portal-account-view").PortalAccountView | null })
        ?.data ?? null;
    },
    setPortalSessionStatus: async (companyId, portal, workerId, patch) => {
      await fetchJson("/portal-account/session-status", {
        method: "PATCH",
        body: JSON.stringify({ companyId, portal, workerId, ...patch }),
        idempotencyKey: `session-status:${companyId}:${portal}`,
      });
    },
    markWaitingOtp: async (jobId, workerId, stage) => {
      await fetchJson("/jobs/mark-waiting-otp", {
        method: "POST",
        body: JSON.stringify({ jobId, workerId, stage }),
      });
    },
    pauseWaitingInput: async (jobId, workerId, input) => {
      const res = await fetchJson("/jobs/pause-waiting-input", {
        method: "POST",
        body: JSON.stringify({ jobId, workerId, ...input }),
        idempotencyKey: `pause:${jobId}`,
      });
      return res.ok && Boolean((res.body as { data?: { ok?: boolean } })?.data?.ok);
    },
    getContractIntegration: async (contractId, workerId) => {
      const q = new URLSearchParams({ contractId, workerId });
      const res = await fetchJson(`/contract-integration?${q.toString()}`, { method: "GET" });
      return (res.body as { data?: { externalRentalDid: string | null } })?.data ?? null;
    },
    ingestObservations: async (workerId, input) => {
      const res = await fetchJson("/ingest/observations", {
        method: "POST",
        body: JSON.stringify({ workerId, ...input }),
        idempotencyKey: `ingest:${input.companyId}:${input.syncKind}:${Date.now()}`,
      });
      return ((res.body as { data?: Record<string, unknown> })?.data ?? {}) as Record<string, unknown>;
    },
    notifyLoginOtpRequired: async (input) => {
      await fetchJson("/login-otp/notify", {
        method: "POST",
        body: JSON.stringify(input),
      });
    },
    waitLoginOtp: async (companyId, portal, workerId, timeoutMs, pollIntervalMs) => {
      const res = await fetchJson("/login-otp/wait", {
        method: "POST",
        body: JSON.stringify({ companyId, portal, workerId, timeoutMs, pollIntervalMs }),
      });
      return (res.body as { data?: { code?: string | null } })?.data?.code ?? null;
    },
    clearLoginOtp: async (companyId, portal, workerId) => {
      await fetchJson("/login-otp/clear", {
        method: "POST",
        body: JSON.stringify({ companyId, portal, workerId }),
      });
    },
    recordFinesSyncError: async (companyId, kind, errorCode, workerId) => {
      await fetchJson("/fines-sync-error", {
        method: "POST",
        body: JSON.stringify({ companyId, kind, errorCode, workerId }),
      });
    },
  };
}