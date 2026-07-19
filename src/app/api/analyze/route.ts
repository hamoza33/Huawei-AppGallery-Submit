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
      const body = (await req.json().catch(() => ({}))) as { url?: unknown; urls?: unknown };
      const candidates = Array.isArray(body.urls)
        ? body.urls
        : typeof body.url === "string"
          ? [body.url]
          : [];
      const urls = candidates.filter((value): value is string => typeof value === "string" && Boolean(value.trim()));
      if (urls.length === 0) return NextResponse.json({ error: "Provide at least one AppGallery URL" }, { status: 400 });
      if (urls.length > 20) return NextResponse.json({ error: "A maximum of 20 links can be analyzed at once" }, { status: 400 });
      if (urls.length === 1 && !Array.isArray(body.urls)) {
        const updated = await createAppGalleryAnalysis(urls[0]);
        return NextResponse.json(formatAnalysisResponse(updated));
      }
      const results: Array<{ url: string; analysis?: ReturnType<typeof formatAnalysisResponse>; error?: string }> = [];
      for (const url of urls) {
        try {
          const updated = await createAppGalleryAnalysis(url);
          results.push({ url, analysis: formatAnalysisResponse(updated) });
        } catch (error) {
          results.push({ url, error: error instanceof Error ? error.message : "Analysis failed" });
        }
      }
      return NextResponse.json({ results });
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
