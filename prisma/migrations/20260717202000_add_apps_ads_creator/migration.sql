-- CreateEnum
CREATE TYPE "AppsAdsRunMode" AS ENUM ('APP_ONLY', 'ADS_ONLY', 'BOTH');

-- CreateEnum
CREATE TYPE "AppsAdsRunStatus" AS ENUM ('QUEUED', 'RUNNING', 'SUCCEEDED', 'PARTIAL', 'FAILED');

-- CreateEnum
CREATE TYPE "AppsAdsResultStatus" AS ENUM ('PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED');

-- CreateTable
CREATE TABLE "AppsAdsRun" (
    "id" TEXT NOT NULL,
    "mode" "AppsAdsRunMode" NOT NULL,
    "packages" TEXT[],
    "status" "AppsAdsRunStatus" NOT NULL DEFAULT 'QUEUED',
    "errorMessage" TEXT,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AppsAdsRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AppsAdsResult" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "packageName" TEXT NOT NULL,
    "projectName" TEXT NOT NULL,
    "status" "AppsAdsResultStatus" NOT NULL DEFAULT 'PENDING',
    "step" TEXT,
    "agcProjectId" TEXT,
    "agcAppId" TEXT,
    "adsAppId" TEXT,
    "adUnitIds" JSONB,
    "errorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AppsAdsResult_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AppsAdsRun_status_createdAt_idx" ON "AppsAdsRun"("status", "createdAt");

-- CreateIndex
CREATE INDEX "AppsAdsResult_runId_idx" ON "AppsAdsResult"("runId");

-- CreateIndex
CREATE INDEX "AppsAdsResult_packageName_idx" ON "AppsAdsResult"("packageName");

-- AddForeignKey
ALTER TABLE "AppsAdsResult" ADD CONSTRAINT "AppsAdsResult_runId_fkey" FOREIGN KEY ("runId") REFERENCES "AppsAdsRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
