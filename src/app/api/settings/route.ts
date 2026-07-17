import { NextResponse } from "next/server";
import { getAiSettingsView, SK } from "@/lib/ai-config";
import { deleteSetting, setSetting } from "@/lib/settings";
import { PROMPT_KEYS, validatePromptTemplate, type PromptKind } from "@/lib/prompt-templates";

export const runtime = "nodejs";
const CLEAR = "__CLEAR__";

interface SaveBody {
  textModel?: string;
  imageModel?: string;
  keys?: { text?: string; image?: string };
  prompts?: Partial<Record<PromptKind, string>>;
  resetPrompts?: PromptKind[];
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

  const promptKinds = Object.keys(PROMPT_KEYS) as PromptKind[];
  for (const kind of body.resetPrompts ?? []) {
    if (promptKinds.includes(kind)) await deleteSetting(PROMPT_KEYS[kind]);
  }
  for (const kind of promptKinds) {
    const value = body.prompts?.[kind];
    if (value === undefined) continue;
    const validationError = validatePromptTemplate(kind, value);
    if (validationError) return NextResponse.json({ error: `${kind}: ${validationError}` }, { status: 400 });
    await setSetting(PROMPT_KEYS[kind], value.trim());
  }

  return NextResponse.json(await getAiSettingsView());
}
