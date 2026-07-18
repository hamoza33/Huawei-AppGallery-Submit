import { NextResponse } from "next/server";
import { generateGameIcon, getIconStyle, validateGameName } from "@/lib/icon-creator";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(request: Request) {
  try {
    const contentType = request.headers.get("content-type") || "";
    if (!contentType.includes("application/json")) {
      return NextResponse.json({ error: "Content-Type must be application/json." }, { status: 415 });
    }
    const body = await request.json().catch(() => null) as { gameName?: unknown; style?: unknown } | null;
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
    }
    const gameName = validateGameName(body.gameName);
    const style = getIconStyle(body.style);
    const image = await generateGameIcon(gameName, style.id);
    return new NextResponse(new Uint8Array(image), {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Content-Length": String(image.length),
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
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
