import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

export const runtime = "nodejs";

type RegenerateKind = "metadata" | "screenshots";
const JOB_KIND = { metadata: "GENERATE_METADATA", screenshots: "GENERATE_SCREENSHOTS" } as const;

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await req.json().catch(() => ({}))) as { kind?: unknown; requestId?: unknown };
  if (body.kind !== "metadata" && body.kind !== "screenshots") {
    return NextResponse.json({ error: "kind must be metadata or screenshots" }, { status: 400 });
  }
  const kind = body.kind as RegenerateKind;
  const requestId = typeof body.requestId === "string" && /^[a-f0-9-]{16,64}$/i.test(body.requestId) ? body.requestId : null;
  if (!requestId) return NextResponse.json({ error: "A valid regeneration request ID is required" }, { status: 400 });
  const upload = await prisma.upload.findUnique({ where: { id }, select: { id: true, apkPath: true } });
  if (!upload) return NextResponse.json({ error: "Upload not found" }, { status: 404 });

  const existing = await prisma.job.findUnique({ where: { requestId }, select: { id: true, status: true, kind: true } });
  if (existing) return NextResponse.json({ jobId: existing.id, kind, status: existing.status });

  const active = await prisma.job.findFirst({
    where: { uploadId: id, kind: JOB_KIND[kind], status: { in: ["QUEUED", "RUNNING"] } },
    select: { id: true, status: true },
  });
  if (active) return NextResponse.json({ error: `${kind} regeneration is already ${active.status.toLowerCase()}` }, { status: 409 });

  const job = await prisma.job.create({
    data: { requestId, uploadId: id, kind: JOB_KIND[kind], status: "QUEUED", maxAttempts: 2 },
  });
  await prisma.upload.update({
    where: { id },
    data: {
      status: kind === "metadata" ? "GENERATING_METADATA" : "GENERATING_SCREENSHOTS",
      currentStep: `regenerate-${kind}`,
      progress: kind === "metadata" ? 25 : 70,
      errorMessage: null,
    },
  });
  await prisma.uploadEvent.create({ data: { uploadId: id, level: "info", message: `Queued ${kind} regeneration` } });
  return NextResponse.json({ jobId: job.id, kind, status: job.status }, { status: 202 });
}
