import { createReadStream } from "fs";
import { stat } from "fs/promises";
import path from "path";
import { Readable } from "stream";
import { NextResponse } from "next/server";
import { getGeneratedIconRecord } from "@/lib/icon-creator";

export const runtime = "nodejs";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const icon = await getGeneratedIconRecord(id);
  if (!icon) return NextResponse.json({ error: "Not found" }, { status: 404 });
  try {
    const info = await stat(icon.filePath);
    const stream = createReadStream(icon.filePath);
    const webStream = Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array>;
    const { searchParams } = new URL(req.url);
    const safeName = `${icon.gameName.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "game"}-icon-512.png`;
    const disposition = searchParams.get("download") === "1" ? "attachment" : "inline";
    return new NextResponse(webStream, {
      headers: {
        "Content-Type": "image/png",
        "Content-Length": String(info.size),
        "Content-Disposition": `${disposition}; filename="${path.basename(safeName)}"`,
        "Cache-Control": "private, max-age=86400",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return NextResponse.json({ error: "Icon file missing on disk" }, { status: 404 });
  }
}
