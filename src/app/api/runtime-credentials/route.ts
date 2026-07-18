import { NextResponse } from "next/server";
import { getCredentialsView, updateCredentials } from "@/lib/credentials";

export const runtime = "nodejs";

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
}

export async function GET() {
  return NextResponse.json({ fields: await getCredentialsView() });
}

export async function PUT(request: Request) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
  const body = await request.json().catch(() => null) as { values?: unknown } | null;
  try {
    await updateCredentials(body?.values);
    return NextResponse.json({ fields: await getCredentialsView() });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid settings" }, { status: 400 });
  }
}
