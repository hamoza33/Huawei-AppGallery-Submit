import { NextResponse } from "next/server";
import { getScreenshotStyleView, saveScreenshotStyle } from "@/lib/screenshot-style";

export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json(await getScreenshotStyleView());
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    selectedId?: string;
    customPrompt?: string;
  };
  try {
    await saveScreenshotStyle(body.selectedId ?? "", body.customPrompt ?? "");
    return NextResponse.json(await getScreenshotStyleView());
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}
