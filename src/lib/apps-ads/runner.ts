import { prisma } from "@/lib/db";
import { getAppsAdsSettings } from "./settings";
import { runAppsAdsResult } from "./automation";

export async function processAppsAdsRun(runId: string) {
  const run = await prisma.appsAdsRun.update({
    where: { id: runId },
    data: { status: "RUNNING", startedAt: new Date(), errorMessage: null },
    include: { results: { orderBy: { createdAt: "asc" } } },
  });
  const settings = await getAppsAdsSettings();
  let failed = 0;
  for (const result of run.results) {
    try {
      await runAppsAdsResult(result.id, run.mode, settings);
    } catch {
      failed += 1;
    }
  }
  const status = failed === 0 ? "SUCCEEDED" : failed === run.results.length ? "FAILED" : "PARTIAL";
  await prisma.appsAdsRun.update({
    where: { id: runId },
    data: {
      status,
      finishedAt: new Date(),
      errorMessage: failed ? `${failed} package(s) failed` : null,
    },
  });
}
