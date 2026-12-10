import { NextResponse } from "next/server";
import { env } from "@/config/env";
import { resolveStaffApiProxyUpstream } from "@/infrastructure/api/e2e-backend-api-proxy";

export const dynamic = "force-dynamic";

async function upstreamOrigin(): Promise<string> {
  const port = process.env.RBAC_E2E_API_PORT?.trim();
  if (port && /^\d{2,5}$/.test(port)) return `http://127.0.0.1:${port}`;
  const proxy = resolveStaffApiProxyUpstream();
  if (proxy) return proxy;
  const fromEnv = env.apiUrl;
  if (!fromEnv) throw new Error("BACKEND_API_URL_UNCONFIGURED");
  return fromEnv;
}

export async function GET() {
  if (process.env.TARS_VISUAL_E2E !== "1") {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  const publicUrl = process.env.NEXT_PUBLIC_API_URL?.trim() ?? "";
  return NextResponse.json({
    rbacE2eApiPort: process.env.RBAC_E2E_API_PORT ?? null,
    apiUpstreamUrl: process.env.API_UPSTREAM_URL ?? null,
    nextPublicApiUrl: publicUrl,
    envApiUrl: env.apiUrl,
    proxyUpstream: resolveStaffApiProxyUpstream(),
  });
}

export async function POST(request: Request) {
  if (process.env.TARS_VISUAL_E2E !== "1") {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  const body = (await request.json()) as { email?: string; password?: string };
  const origin = await upstreamOrigin();
  const loginRes = await fetch(`${origin}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ email: body.email, password: body.password }),
  });
  const loginText = await loginRes.text();
  if (!loginRes.ok) {
    return NextResponse.json({ origin, loginStatus: loginRes.status, loginText: loginText.slice(0, 200) });
  }
  const loginJson = JSON.parse(loginText) as { data: { accessToken: string } };
  const meRes = await fetch(`${origin}/auth/me`, {
    headers: { authorization: `Bearer ${loginJson.data.accessToken}`, accept: "application/json" },
  });
  const meText = await meRes.text();
  return NextResponse.json({
    origin,
    loginStatus: loginRes.status,
    meStatus: meRes.status,
    meOk: meRes.ok,
    meSnippet: meText.slice(0, 160),
  });
}