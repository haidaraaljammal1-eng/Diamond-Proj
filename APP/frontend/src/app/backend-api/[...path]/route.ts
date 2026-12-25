import { type NextRequest, NextResponse } from "next/server";
import {
  isEventStreamPath,
  pickUpstreamRequestHeaders,
  proxyE2eStaffApiRequest,
  proxyE2eStaffApiStream,
  wantsEventStream,
} from "@/infrastructure/api/e2e-backend-api-proxy";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = { params: Promise<{ path: string[] }> };

async function handle(request: NextRequest, context: RouteContext) {
  const { path } = await context.params;
  const headers = pickUpstreamRequestHeaders(request.headers);
  if (
    wantsEventStream(request.headers) ||
    wantsEventStream(headers) ||
    isEventStreamPath(path)
  ) {
    return proxyE2eStaffApiStream({
      method: request.method,
      pathSegments: path,
      search: request.nextUrl.search,
      headers,
      signal: request.signal,
    });
  }

  const body =
    request.method !== "GET" && request.method !== "HEAD"
      ? await request.arrayBuffer()
      : undefined;

  const result = await proxyE2eStaffApiRequest({
    method: request.method,
    pathSegments: path,
    search: request.nextUrl.search,
    headers,
    body,
    signal: request.signal,
  });

  return new NextResponse(result.body, {
    status: result.status,
    statusText: result.statusText,
    headers: result.headers,
  });
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
export const HEAD = handle;
export const OPTIONS = handle;
