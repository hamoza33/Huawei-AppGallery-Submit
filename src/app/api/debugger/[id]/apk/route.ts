import { createReadStream } from "fs";
import { stat } from "fs/promises";
import { Readable } from "stream";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

export const runtime = "nodejs";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const run = await prisma.debugRun.findUnique({ where: { id }, select: { apkPath: true, filename: true } });
  if (!run) return NextResponse.json({ error: "Debug run not found" }, { status: 404 });
  try {
    const info = await stat(run.apkPath);
    return new Response(Readable.toWeb(createReadStream(run.apkPath)) as ReadableStream, {
      headers: { "Content-Type": "application/vnd.android.package-archive", "Content-Length": String(info.size), "Content-Disposition": `attachment; filename="${run.filename.replace(/["\\]/g, "-")}"`, "Cache-Control": "private, no-store" },
    });
  } catch {
    return NextResponse.json({ error: "APK file is no longer available" }, { status: 410 });
  }
}
