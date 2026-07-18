import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { AD_UNIT_TYPES } from "@/lib/apps-ads/settings";

export const runtime = "nodejs";

function csvCell(value: unknown) {
  const text = value == null ? "" : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const requested = url.searchParams.get("ids")?.split(",").map((id) => id.trim()).filter(Boolean) || [];
  const results = await prisma.appsAdsResult.findMany({
    where: requested.length ? { id: { in: requested } } : undefined,
    orderBy: { createdAt: "asc" },
    include: { run: { select: { id: true, mode: true, status: true, createdAt: true } } },
  });
  const requestedSet = new Set(requested);
  const ordered = requested.length
    ? [...results].sort((a, b) => requested.indexOf(a.id) - requested.indexOf(b.id))
    : results;
  if (requested.length && ordered.length !== requestedSet.size) return NextResponse.json({ error: "One or more selected games were not found." }, { status: 404 });

  const headers = ["Package", "Project name", "Run ID", "Mode", "Status", "AGC Project ID", "Huawei App ID", "Publisher Site ID", ...AD_UNIT_TYPES.map((type) => `${type} Ad ID`), "Error", "Created at"];
  const rows = ordered.map((result) => {
    const ids = result.adUnitIds && typeof result.adUnitIds === "object" && !Array.isArray(result.adUnitIds)
      ? result.adUnitIds as Record<string, unknown>
      : {};
    return [
      result.packageName,
      result.projectName,
      result.run.id,
      result.run.mode,
      result.status,
      result.agcProjectId,
      result.agcAppId,
      result.adsAppId,
      ...AD_UNIT_TYPES.map((type) => ids[type] || ""),
      result.errorMessage,
      result.createdAt.toISOString(),
    ];
  });
  const csv = [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
  const scope = requested.length ? "selected" : "all";
  return new NextResponse(`\uFEFF${csv}`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="huawei-apps-ads-${scope}-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
