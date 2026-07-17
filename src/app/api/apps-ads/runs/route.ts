import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { deriveProjectName, parsePackageLines, validatePackageName } from "@/lib/apps-ads/package";

export const runtime = "nodejs";

const CreateRunSchema = z.object({
  packages: z.string().min(1),
  mode: z.enum(["APP_ONLY", "ADS_ONLY", "BOTH"]),
});

export async function GET() {
  const runs = await prisma.appsAdsRun.findMany({
    orderBy: { createdAt: "desc" },
    take: 50,
    include: { results: { orderBy: { createdAt: "asc" } } },
  });
  return NextResponse.json({ runs });
}

export async function POST(req: Request) {
  const body = CreateRunSchema.parse(await req.json());
  const packages = parsePackageLines(body.packages);
  if (!packages.length) return NextResponse.json({ error: "Enter at least one package name." }, { status: 400 });
  const errors = packages.map((pkg) => [pkg, validatePackageName(pkg)] as const).filter(([, err]) => err);
  if (errors.length) {
    return NextResponse.json({ error: errors.map(([pkg, err]) => `${pkg}: ${err}`).join("\n") }, { status: 400 });
  }
  const run = await prisma.appsAdsRun.create({
    data: {
      mode: body.mode,
      packages,
      results: { create: packages.map((packageName) => ({ packageName, projectName: deriveProjectName(packageName) })) },
    },
    include: { results: true },
  });
  return NextResponse.json({ run });
}
