import { NextResponse } from "next/server";
import { AuthError } from "next-auth";
import { signIn } from "@/auth";

export const dynamic = "force-dynamic";

/** Isolated Playwright only: server-side Credentials signIn (same authorize path as LoginScreen). */
export async function POST(request: Request) {
  if (process.env.TARS_VISUAL_E2E !== "1") {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  const body = (await request.json()) as { email?: string; password?: string };
  if (!body.email?.trim() || !body.password) {
    return NextResponse.json({ error: "validation" }, { status: 400 });
  }
  try {
    const result = await signIn("credentials", {
      email: body.email,
      password: body.password,
      redirect: false,
    });
    return NextResponse.json({ ok: true, result });
  } catch (error) {
    const message =
      error instanceof AuthError
        ? error.type
        : error instanceof Error
          ? error.message
          : "sign_in_failed";
    return NextResponse.json({ ok: false, error: message }, { status: 401 });
  }
}