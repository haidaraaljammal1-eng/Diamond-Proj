import { env } from "@/config/env";
import type { TarsSessionRow } from "../types/tars-session.types";

export interface TarsRealtimeHandlers {
  onSessions: (rows: TarsSessionRow[]) => void;
  onStatus: (status: "connected" | "polling" | "error") => void;
}

const PATH = "/integrations/tars/sessions/stream";

async function accessToken(): Promise<string | undefined> {
  if (typeof window === "undefined") return undefined;
  try {
    const response = await fetch("/api/auth/session", {
      credentials: "include",
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
    if (response.ok) {
      const session = (await response.json()) as { accessToken?: string };
      if (session.accessToken) return session.accessToken;
    }
  } catch {
    /* ignore */
  }
  return undefined;
}

export class TarsRealtimeClient {
  private handlers = new Set<TarsRealtimeHandlers>();
  private abort: AbortController | null = null;
  private connectInFlight: Promise<void> | null = null;

  addHandler(handler: TarsRealtimeHandlers): () => void {
    this.handlers.add(handler);
    if (!this.abort && !this.connectInFlight) void this.connect();
    return () => {
      this.handlers.delete(handler);
      if (this.handlers.size === 0) {
        this.abort?.abort();
        this.abort = null;
        this.connectInFlight = null;
      }
    };
  }

  private async connect(): Promise<void> {
    if (this.connectInFlight) return this.connectInFlight;
    this.connectInFlight = this.connectInner().finally(() => {
      this.connectInFlight = null;
    });
    return this.connectInFlight;
  }

  private async connectInner(): Promise<void> {
    const token = await accessToken();
    if (!token) return;
    this.abort = new AbortController();
    try {
      const response = await fetch(`${env.apiUrl.replace(/\/$/, "")}${PATH}`, {
        headers: { Authorization: `Bearer ${token}`, Accept: "text/event-stream" },
        signal: this.abort.signal,
      });
      if (!response.ok || !response.body) throw new Error("sse failed");
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      this.emitStatus("connected");
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split("\n\n");
        buffer = parts.pop() ?? "";
        for (const chunk of parts) {
          const dataLine = chunk.split("\n").find((l) => l.startsWith("data: "));
          if (!dataLine) continue;
          const json = dataLine.slice(6);
          try {
            this.emitSessions(JSON.parse(json) as TarsSessionRow[]);
          } catch {
            // ignore malformed frames
          }
        }
      }
      this.emitStatus("polling");
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      this.emitStatus("polling");
    } finally {
      if (this.handlers.size === 0) {
        this.abort?.abort();
        this.abort = null;
      }
    }
  }

  private emitSessions(rows: TarsSessionRow[]): void {
    for (const h of this.handlers) {
      try {
        h.onSessions(rows);
      } catch {
        /* handler error must not break SSE loop */
      }
    }
  }

  private emitStatus(status: "connected" | "polling" | "error"): void {
    for (const h of this.handlers) {
      try {
        h.onStatus(status);
      } catch {
        /* ignore */
      }
    }
  }
}