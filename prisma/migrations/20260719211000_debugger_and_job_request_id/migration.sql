ALTER TABLE "Job" ADD COLUMN "requestId" TEXT;
CREATE UNIQUE INDEX "Job_requestId_key" ON "Job"("requestId");

CREATE TABLE "DebugRun" (
  "id" TEXT NOT NULL,
  "requestId" TEXT,
  "source" TEXT NOT NULL,
  "sourceUrl" TEXT,
  "filename" TEXT NOT NULL,
  "apkPath" TEXT NOT NULL,
  "apkSize" BIGINT NOT NULL,
  "packageName" TEXT,
  "status" TEXT NOT NULL DEFAULT 'QUEUED',
  "step" TEXT,
  "candidateIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "logExcerpt" TEXT,
  "errorMessage" TEXT,
  "startedAt" TIMESTAMP(3),
  "finishedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DebugRun_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DebugRun_requestId_key" ON "DebugRun"("requestId");
CREATE INDEX "DebugRun_status_createdAt_idx" ON "DebugRun"("status", "createdAt");
