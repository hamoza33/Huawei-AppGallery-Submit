import Link from "next/link";
import { prisma } from "@/lib/db";
import { AppsAdsCreator } from "@/components/apps-ads/AppsAdsCreator";

export const dynamic = "force-dynamic";

export default async function AppsAdsPage() {
  const runs = await prisma.appsAdsRun.findMany({
    orderBy: { createdAt: "desc" },
    take: 25,
    include: { results: { orderBy: { createdAt: "asc" } } },
  });
  return (
    <div className="space-y-6">
      <div>
        <Link href="/" className="text-sm text-brand hover:underline">← Dashboard</Link>
        <h1 className="mt-2 text-2xl font-bold">Apps and Ads Creator</h1>
        <p className="text-sm text-neutral-500">Create Huawei AGC projects/apps and Huawei Ads units from package names.</p>
      </div>
      <AppsAdsCreator initialRuns={runs as any} />
    </div>
  );
}
