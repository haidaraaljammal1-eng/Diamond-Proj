function resolveApiUrl(): string {
  if (typeof window !== "undefined") {
    // Browser stays on the page origin. The route handler forwards to the backend.
    if (process.env.NEXT_PUBLIC_API_PROXY === "true") {
      return `${window.location.origin}/backend-api`;
    }
    return (process.env.NEXT_PUBLIC_API_URL ?? "").replace(/\/$/, "");
  }
  // Server components / Route Handlers / NextAuth authorize (not inlined NEXT_PUBLIC in actions).
  const e2ePort = process.env.RBAC_E2E_API_PORT?.trim();
  if (e2ePort && /^\d{2,5}$/.test(e2ePort)) {
    return `http://127.0.0.1:${e2ePort}`;
  }
  const upstream = process.env.API_UPSTREAM_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "";
  return upstream.replace(/\/$/, "");
}

export const env = {
  get apiUrl() {
    return resolveApiUrl();
  },
} as const;