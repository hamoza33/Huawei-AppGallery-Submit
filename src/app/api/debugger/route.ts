import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { createDebugRunFromFile, createDebugRunFromUrl, serializeDebugRun } from "@/lib/debugger";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET() {
  const runs = await prisma.debugRun.findMany({ orderBy: { createdAt: "desc" }, take: 50 });
  return NextResponse.json({ runs: runs.map(serializeDebugRun) });
}

export async function POST(request: Request) {
  try {
    const form = await request.formData();
    const requestId = form.get("requestId");
    if (typeof requestId !== "string" || !/^[a-f0-9-]{16,64}$/i.test(requestId)) return NextResponse.json({ error: "A valid request ID is required." }, { status: 400 });
    const existing = await prisma.debugRun.findUnique({ where: { requestId } });
    if (existing) return NextResponse.json({ run: serializeDebugRun(existing) });
    const submittedMode = form.get("mode");
    const mode = submittedMode === "DEX" || submittedMode === "APKTOOL" ? submittedMode : "VMOS";
    const file = form.get("apk");
    const url = form.get("url");
    const hasFile = file instanceof File && file.size > 0;
    const hasUrl = typeof url === "string" && Boolean(url.trim());
    if (hasFile === hasUrl) return NextResponse.json({ error: "Provide either one APK or one AppGallery link." }, { status: 400 });
    const run = hasFile ? await createDebugRunFromFile(file, requestId, mode) : await createDebugRunFromUrl(String(url), requestId, mode);
    return NextResponse.json({ run: serializeDebugRun(run) }, { status: 202 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not start debugger" }, { status: 400 });
  }
}
