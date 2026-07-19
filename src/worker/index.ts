// Lightweight DB-polling worker. Picks up queued jobs and runs them.
// Run with: `npm run worker` (separate process from Next.js).
import { prisma } from "../lib/db";
import { runPreparationPipeline, publishApprovedUpload, stepGenerateMetadata, stepTranslate, stepGenerateScreenshots, stepReadyForReview } from "../lib/workflow";
import { cleanupExpiredApks } from "../lib/cleanup";
import { processAppsAdsRun } from "../lib/apps-ads/runner";
import { processNextDebugRun } from "../lib/debugger";

const POLL_MS = parseInt(process.env.WORKER_POLL_INTERVAL_MS || "5000", 10);
const CLEANUP_INTERVAL_MS = parseInt(process.env.CLEANUP_INTERVAL_MS || "3600000", 10); // hourly
let lastCleanup = 0;

async function recoverInterruptedJobs() {
  // This runs once when the sole worker process starts. Any RUNNING row belongs
  // to the previous process and cannot still be executing, so recover it now.
  const stale = await prisma.job.findMany({
    where: { status: "RUNNING" },
    select: { id: true, uploadId: true, kind: true },
  });
  if (!stale.length) return;
  await prisma.job.updateMany({
    where: { id: { in: stale.map((job) => job.id) } },
    data: { status: "QUEUED", scheduledAt: new Date(), startedAt: null, finishedAt: null, errorMessage: "Recovered after worker interruption" },
  });
  console.log(`[worker] recovered ${stale.length} interrupted job(s): ${stale.map((job) => `${job.kind}:${job.uploadId}`).join(", ")}`);
}

async function maybeRunCleanup() {
  const now = Date.now();
  if (now - lastCleanup < CLEANUP_INTERVAL_MS) return;
  lastCleanup = now;
  try {
    const removed = await cleanupExpiredApks();
    if (removed > 0) console.log(`[worker] cleanup removed ${removed} expired APK(s)`);
  } catch (err) {
    console.error("[worker] cleanup failed:", err);
  }
}

async function processOneAppsAdsRun() {
  const candidate = await prisma.appsAdsRun.findFirst({
    where: { status: "QUEUED" },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  if (!candidate) return false;

  const claimed = await prisma.appsAdsRun.updateMany({
    where: { id: candidate.id, status: "QUEUED" },
    data: { status: "RUNNING", startedAt: new Date(), errorMessage: null },
  });
  if (claimed.count !== 1) return false;

  try {
    await processAppsAdsRun(candidate.id);
  } catch (err) {
    await prisma.appsAdsRun.update({
      where: { id: candidate.id },
      data: { status: "FAILED", finishedAt: new Date(), errorMessage: err instanceof Error ? err.message : String(err) },
    });
  }
  return true;
}

async function processOneJob() {
  // Atomically claim a job using a transaction
  const job = await prisma.$transaction(async (tx) => {
    const candidate = await tx.job.findFirst({
      where: {
        status: "QUEUED",
        scheduledAt: { lte: new Date() },
      },
      orderBy: { scheduledAt: "asc" },
    });
    if (!candidate) return null;
    return tx.job.update({
      where: { id: candidate.id },
      data: { status: "RUNNING", startedAt: new Date(), attempts: { increment: 1 } },
    });
  });

  if (!job) return false;

  try {
    if (job.kind === "PARSE_APK") {
      await runPreparationPipeline(job.uploadId);
    } else if (job.kind === "GENERATE_METADATA") {
      await stepGenerateMetadata(job.uploadId);
      await stepTranslate(job.uploadId);
      await stepReadyForReview(job.uploadId);
    } else if (job.kind === "GENERATE_SCREENSHOTS") {
      await stepGenerateScreenshots(job.uploadId);
      await stepReadyForReview(job.uploadId);
    } else if (job.kind === "PUBLISH_TO_HUAWEI") {
      await publishApprovedUpload(job.uploadId);
    } else {
      // Standalone translation is currently subsumed by metadata regeneration.
    }
    await prisma.job.update({
      where: { id: job.id },
      data: { status: "SUCCEEDED", finishedAt: new Date() },
    });
  } catch (err) {
    const message = (err as Error).message;
    const status = job.attempts >= job.maxAttempts ? "FAILED" : "QUEUED";
    await prisma.job.update({
      where: { id: job.id },
      data: {
        status,
        errorMessage: message,
        finishedAt: status === "FAILED" ? new Date() : null,
        scheduledAt:
          status === "QUEUED" ? new Date(Date.now() + 30_000 * job.attempts) : job.scheduledAt,
      },
    });
  }
  return true;
}

async function main() {
  console.log(`[worker] started, polling every ${POLL_MS}ms`);
  await recoverInterruptedJobs();
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      await maybeRunCleanup();
      const did = (await processOneAppsAdsRun()) || (await processOneJob()) || (await processNextDebugRun());
      if (!did) await new Promise((r) => setTimeout(r, POLL_MS));
    } catch (err) {
      console.error("[worker] tick failed:", err);
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
  }
}

main().catch((err) => {
  console.error("[worker] fatal:", err);
  process.exit(1);
});
