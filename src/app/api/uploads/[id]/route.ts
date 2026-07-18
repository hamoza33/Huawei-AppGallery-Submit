import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

export const runtime = "nodejs";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [upload, publishStepEvents] = await Promise.all([
    prisma.upload.findUnique({
      where: { id },
      include: {
        huaweiApp: true,
        localizations: { orderBy: { locale: "asc" } },
        screenshots: { orderBy: { ordering: "asc" } },
        events: { orderBy: { createdAt: "desc" }, take: 100 },
        jobs: { orderBy: { createdAt: "desc" }, take: 50 },
      },
    }),
    prisma.uploadEvent.findMany({
      where: { uploadId: id, message: { contains: "[step:publish:" } },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  if (!upload) return NextResponse.json({ error: "Not found" }, { status: 404 });
  // Keep compact recent logs for the UI, but always include every publish-step
  // marker. Verbose Fastlane output can otherwise push early completion events
  // (Template/Countries/Privacy tags) out of the 100-event polling window.
  const eventsById = new Map([...upload.events, ...publishStepEvents].map((event) => [event.id, event]));
  const events = [...eventsById.values()].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  // Coerce BigInt for JSON serialization.
  const safe = {
    ...upload,
    events,
    apkSize: upload.apkSize.toString(),
  };
  return NextResponse.json({ upload: safe });
}
