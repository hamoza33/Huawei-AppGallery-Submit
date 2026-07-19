-- Prevent retries of a completed icon-generation request from creating duplicates.
ALTER TABLE "GeneratedIcon" ADD COLUMN "requestId" TEXT;
CREATE UNIQUE INDEX "GeneratedIcon_requestId_key" ON "GeneratedIcon"("requestId");
