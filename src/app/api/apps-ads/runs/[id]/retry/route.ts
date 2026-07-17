import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

export const runtime = "nodejs";

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const run = await prisma.appsAdsRun.findUnique({ where: { id }, include: { results: true } });
  if (!run) return NextResponse.json({ error: "Run not found" }, { status: 404 });
  if (!["FAILED", "PARTIAL"].includes(run.status)) return NextResponse.json({ error: `Only FAILED/PARTIAL runs can be retried (status=${run.status}).` }, { status: 400 });

  await prisma.$transaction([
    prisma.appsAdsResult.updateMany({
      where: { runId: id, status: "FAILED" },
      data: { status: "PENDING", step: "Retry queued; preserving existing IDs", errorMessage: null },
    }),
    prisma.appsAdsRun.update({
      where: { id },
      data: { status: "QUEUED", errorMessage: null, finishedAt: null, startedAt: null },
    }),
  ]);

  const next = await prisma.appsAdsRun.findUniqueOrThrow({ where: { id }, include: { results: { orderBy: { createdAt: "asc" } } } });
  return NextResponse.json({ run: next });
}
