-- Add durable analyzer metadata for AppGallery-link analyses and deletion state.
ALTER TABLE "ApkAnalysis" ADD COLUMN "sourceUrl" TEXT;
ALTER TABLE "ApkAnalysis" ADD COLUMN "appStoreId" TEXT;
ALTER TABLE "ApkAnalysis" ADD COLUMN "apkDeletedAt" TIMESTAMP(3);
ALTER TABLE "ApkAnalysis" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'COMPLETED';
ALTER TABLE "ApkAnalysis" ADD COLUMN "errorMessage" TEXT;
CREATE INDEX "ApkAnalysis_source_createdAt_idx" ON "ApkAnalysis"("source", "createdAt");

-- Persist generated icon metadata while storing PNG files on the VPS filesystem.
CREATE TABLE "GeneratedIcon" (
    "id" TEXT NOT NULL,
    "gameName" TEXT NOT NULL,
    "style" TEXT NOT NULL,
    "filePath" TEXT NOT NULL,
    "fileSize" INTEGER NOT NULL,
    "width" INTEGER NOT NULL DEFAULT 512,
    "height" INTEGER NOT NULL DEFAULT 512,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GeneratedIcon_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "GeneratedIcon_createdAt_idx" ON "GeneratedIcon"("createdAt");
