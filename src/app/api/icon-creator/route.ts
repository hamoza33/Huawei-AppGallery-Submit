import { NextResponse } from "next/server";
import { generateGameIcon, getGeneratedIconByRequestId, getIconStyle, listGeneratedIcons, saveGeneratedIcon, validateGameName } from "@/lib/icon-creator";

export const runtime = "nodejs";
export const maxDuration = 300;

function serialize(icon: { id: string; gameName: string; style: string; fileSize: number; width: number; height: number; createdAt: Date }) {
  return {
    id: icon.id,
    gameName: icon.gameName,
    style: icon.style,
    fileSize: icon.fileSize,
    width: icon.width,
    height: icon.height,
    createdAt: icon.createdAt.toISOString(),
    imageUrl: `/api/icon-creator/${icon.id}/file`,
    downloadUrl: `/api/icon-creator/${icon.id}/file?download=1`,
  };
}

export async function GET() {
  const icons = await listGeneratedIcons();
  return NextResponse.json({ icons: icons.map(serialize) });
}

export async function POST(request: Request) {
  try {
    const contentType = request.headers.get("content-type") || "";
    if (!contentType.includes("application/json")) {
      return NextResponse.json({ error: "Content-Type must be application/json." }, { status: 415 });
    }
    const body = await request.json().catch(() => null) as { gameName?: unknown; style?: unknown; requestId?: unknown } | null;
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
    }
    const gameName = validateGameName(body.gameName);
    const style = getIconStyle(body.style);
    const requestId = typeof body.requestId === "string" && /^[a-f0-9-]{16,64}$/i.test(body.requestId) ? body.requestId : null;
    if (!requestId) return NextResponse.json({ error: "A valid generation request ID is required." }, { status: 400 });
    const existing = await getGeneratedIconByRequestId(requestId);
    if (existing) return NextResponse.json({ icon: serialize(existing) });
    const image = await generateGameIcon(gameName, style.id);
    const saved = await saveGeneratedIcon(gameName, style.id, image, requestId);
    return NextResponse.json({ icon: serialize(saved) }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Icon generation failed.";
    const isInputError = /required|at least|exceed|unsupported|choose|valid style/i.test(message);
    const isMissingKey = message.includes("No DuckCoding image API key configured");
    console.error("Icon creator request failed:", message);
    return NextResponse.json(
      { error: isMissingKey ? "Image generation is not configured. Add the DuckCoding image key in Settings." : message },
      { status: isInputError ? 400 : isMissingKey ? 503 : 502 },
    );
  }
}
