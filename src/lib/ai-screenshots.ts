// Four consistent, ASO-oriented Huawei AppGallery screenshots generated with
// DuckCoding gpt-image-2. Frame 1 establishes the character identity; every
// later frame edits that first identity reference while forcing a new concept.
import { promises as fs } from "fs";
import path from "path";
import sharp from "sharp";
import { DUCKCODING_BASE_URL, getImageConfig } from "./ai-config";
import { getPromptTemplates, renderPromptTemplate } from "./prompt-templates";
import type { ParsedApk } from "./apk-parser";
import type { GeneratedScreenshot } from "./screenshots";

const W = 1080;
const H = 1920;
const FRAME_COUNT = 4;
export type AiProvider = "ai_openai" | "ai_gemini";

export function aiImageModelLabel(): string { return "DuckCoding gpt-image-2"; }

export function screenshotPrompt(template: string, appName: string, scene: string, tagline?: string, customPrompt?: string | null, stylePrompt?: string | null): string {
  return renderPromptTemplate(template, {
    appName,
    scene,
    tagline: tagline ? `Use this benefit as supporting creative direction: "${tagline}".` : "",
    customContext: [
      stylePrompt?.trim() ? `CAMPAIGN ART DIRECTION (apply consistently to all four frames): ${stylePrompt.trim()}` : "",
      customPrompt?.trim() ? `Additional factual creative context: ${customPrompt.trim()}.` : "",
    ].filter(Boolean).join("\n\n"),
  });
}

export function buildScreenshotPrompts(template: string, apk: ParsedApk, count: number, taglines: string[], customPrompt?: string | null, stylePrompt?: string | null): string[] {
  const appName = apk.label || apk.packageName || "App";
  const appHint = `${appName} ${apk.packageName}`.toLowerCase();
  const isMakeoverGame = /makeup|make-up|dress.?up|fashion|beauty|salon|hair|stylist/.test(appHint);
  const scenes = isMakeoverGame
    ? [
        "MAKEUP IN PROGRESS — a close-up beauty-vanity scene where the same girl has a natural face and is actively applying makeup with a brush; cosmetics, color palettes, and makeup-choice UI are prominent; do not show a gown, runway, or finished makeover",
        "DRESS-UP IN PROGRESS — the same girl's unchanged face in a wardrobe or fashion-closet scene, actively comparing or trying a clearly new outfit; dress racks, garment choices, and outfit-selection UI are prominent; use a different pose, camera distance, outfit, and background from every other frame; do not show makeup application or a runway reveal",
        "HAIR STYLING IN PROGRESS — the same girl's unchanged face at a salon styling station while her hairstyle is actively being changed; hair tools and hairstyle-choice UI are prominent; use a clearly different hairstyle, outfit, pose, camera angle, and environment; do not repeat the dress-up or makeup composition",
        "FINAL MAKEOVER REVEAL — the same recognizable girl after makeup, outfit, and hair choices, confidently presenting the completed look in a celebratory fashion-show or photo-shoot setting; this is the only finished glamour portrait and must use a distinct full-body composition",
      ]
    : [
        "CORE ACTION IN PROGRESS — show the main character or user actively performing the app's primary action, not a static welcome or final-result screen; use a close or medium action-focused composition",
        "DIFFERENT FEATURE IN PROGRESS — show a clearly different secondary feature, task, environment, props, pose, outfit or state, and camera angle; do not repeat the first frame's layout",
        "CUSTOMIZATION OR PROGRESSION IN PROGRESS — show choices, upgrades, variety, progress, or transformation with a new environment and composition; do not reuse earlier poses or backgrounds",
        "FINAL RESULT OR ACHIEVEMENT — show the satisfying completed outcome or reward in the only celebratory reveal frame, with a distinct wide or full-body composition",
      ];
  return scenes.slice(0, Math.min(count, FRAME_COUNT)).map((scene, index) => screenshotPrompt(template, appName, scene, taglines[index], customPrompt, stylePrompt));
}

interface ImageResponse { data?: Array<{ b64_json?: string; url?: string }> }

async function imageBytes(response: Response): Promise<Buffer> {
  const text = await response.text();
  if (!response.ok) throw new Error(`DuckCoding image request failed: ${response.status} ${text.slice(0, 500)}`);
  const json = JSON.parse(text) as ImageResponse;
  const b64 = json.data?.[0]?.b64_json;
  if (b64) return Buffer.from(b64, "base64");
  const url = json.data?.[0]?.url;
  if (url) return Buffer.from(await (await fetch(url)).arrayBuffer());
  throw new Error("DuckCoding returned no image data");
}

async function generateFirst(prompt: string): Promise<Buffer> {
  const { apiKey, model, baseURL } = await getImageConfig();
  const response = await fetch(`${baseURL}/images/generations`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model, prompt, n: 1, size: "1024x1536", quality: "high", output_format: "png" }),
  });
  return imageBytes(response);
}

async function createIdentityReference(frame: Buffer): Promise<Buffer> {
  // Feed later edits a portrait crop rather than the complete first screenshot.
  // This retains the character's face while avoiding composition/outfit cloning.
  return sharp(frame)
    .extract({ left: Math.round(W * 0.25), top: Math.round(H * 0.1), width: Math.round(W * 0.5), height: Math.round(H * 0.45) })
    .png()
    .toBuffer();
}

async function generateFromIdentityReference(prompt: string, identityReference: Buffer, frameNumber: number): Promise<Buffer> {
  const { apiKey, model, baseURL } = await getImageConfig();
  const form = new FormData();
  form.append("model", model);
  form.append("prompt", `${prompt}\n\nIDENTITY-REFERENCE RULE: The attached first campaign image is supplied only to preserve the exact same main character's face and recognizable identity. Keep her face unchanged, but create a genuinely new screenshot for frame ${frameNumber}: replace the activity, body pose, clothing/styling state, background, props, UI layout, camera angle, and composition according to the requested concept. Do not reproduce or lightly modify the reference composition. Do not keep its dress or hairstyle unless this frame's concept specifically calls for the final reveal.`);
  form.append("image[]", new Blob([new Uint8Array(identityReference)], { type: "image/png" }), "identity-reference.png");
  form.append("input_fidelity", "high");
  form.append("size", "1024x1536");
  form.append("quality", "high");
  form.append("output_format", "png");
  let response = await fetch(`${baseURL}/images/edits`, { method: "POST", headers: { Authorization: `Bearer ${apiKey}` }, body: form });
  // Compatibility fallback for proxies expecting singular `image`.
  if (!response.ok && response.status === 400) {
    const retry = new FormData();
    for (const [key, value] of form.entries()) if (key !== "image[]") retry.append(key, value);
    retry.append("image", new Blob([new Uint8Array(identityReference)], { type: "image/png" }), "identity-reference.png");
    response = await fetch(`${baseURL}/images/edits`, { method: "POST", headers: { Authorization: `Bearer ${apiKey}` }, body: retry });
  }
  return imageBytes(response);
}

export interface AiScreenshotsOpts {
  provider: AiProvider;
  count?: number;
  customPrompt?: string | null;
  stylePrompt?: string | null;
  onProgress?: (msg: string) => Promise<void> | void;
}

export async function generateAiScreenshots(apk: ParsedApk, outDir: string, taglines: string[], opts: AiScreenshotsOpts): Promise<GeneratedScreenshot[]> {
  await fs.mkdir(outDir, { recursive: true });
  const templates = await getPromptTemplates();
  const prompts = buildScreenshotPrompts(templates.screenshots, apk, FRAME_COUNT, taglines, opts.customPrompt, opts.stylePrompt);
  const results: GeneratedScreenshot[] = [];
  let identityReference: Buffer | null = null;

  for (let index = 0; index < prompts.length; index++) {
    try {
      await opts.onProgress?.(`Generating consistent DuckCoding screenshot ${index + 1}/${FRAME_COUNT}`);
      const raw: Buffer = identityReference
        ? await generateFromIdentityReference(prompts[index], identityReference, index + 1)
        : await generateFirst(prompts[index]);
      const normalized: Buffer = await sharp(raw).resize(W, H, { fit: "cover", position: "centre" }).png().toBuffer();
      const outPath = path.join(outDir, `ai-${index + 1}.png`);
      await fs.writeFile(outPath, normalized);
      if (!identityReference) identityReference = await createIdentityReference(normalized);
      results.push({ path: outPath, width: W, height: H, source: "ai" });
    } catch (error) {
      await opts.onProgress?.(`DuckCoding screenshot ${index + 1} failed: ${(error as Error).message}`);
      // Stop: generating later images without the first-frame identity reference would break face consistency.
      break;
    }
  }
  return results;
}

export { DUCKCODING_BASE_URL };
