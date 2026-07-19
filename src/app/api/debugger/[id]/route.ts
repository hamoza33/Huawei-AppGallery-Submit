import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { serializeDebugRun } from "@/lib/debugger";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const run = await prisma.debugRun.findUnique({ where: { id } });
  if (!run) return NextResponse.json({ error: "Debug run not found" }, { status: 404 });
  return NextResponse.json({ run: serializeDebugRun(run) });
}
