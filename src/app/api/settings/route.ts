import { NextResponse } from "next/server";
import { getAiSettingsView, SK } from "@/lib/ai-config";
import { deleteSetting, setSetting } from "@/lib/settings";

export const runtime = "nodejs";
const CLEAR = "__CLEAR__";

interface SaveBody {
  textModel?: string;
  imageModel?: string;
  keys?: { text?: string; image?: string };
}

export async function GET() {
  return NextResponse.json(await getAiSettingsView());
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as SaveBody;
  if (body.textModel?.trim()) await setSetting(SK.textModel, body.textModel.trim());
  if (body.imageModel?.trim()) await setSetting(SK.imageModel, body.imageModel.trim());
  await setSetting(SK.textProvider, "duckcoding");
  await setSetting(SK.imageProvider, "duckcoding");

  for (const [kind, key] of [
    ["text", SK.keyDuckcodingText],
    ["image", SK.keyDuckcodingImage],
  ] as const) {
    const value = body.keys?.[kind];
    if (value === CLEAR) await deleteSetting(key);
    else if (value?.trim()) await setSetting(key, value.trim());
  }

  return NextResponse.json(await getAiSettingsView());
}
