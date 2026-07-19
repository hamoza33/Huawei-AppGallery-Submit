import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { createAppGalleryAnalysis, createUploadAnalysis, formatAnalysisResponse } from "@/lib/analysis-service";

export const runtime = "nodejs";
export const maxDuration = 600;

export async function GET() {
  const analyses = await prisma.apkAnalysis.findMany({
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  return NextResponse.json({ analyses: analyses.map(formatAnalysisResponse) });
}

export async function POST(req: Request) {
  try {
    const contentType = req.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      const body = (await req.json().catch(() => ({}))) as { url?: unknown };
      if (typeof body.url !== "string") {
        return NextResponse.json({ error: "Missing 'url' field" }, { status: 400 });
      }
      const updated = await createAppGalleryAnalysis(body.url);
      return NextResponse.json(formatAnalysisResponse(updated));
    }

    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Missing 'file' field" }, { status: 400 });
    }
    const updated = await createUploadAnalysis(file);
    return NextResponse.json(formatAnalysisResponse(updated));
  } catch (err) {
    const message = err instanceof Error ? err.message : "Analysis failed";
    const status = /missing|only|enter|could not|larger|https|huawei|url|c-id/i.test(message) ? 400 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
