// Four consistent, ASO-oriented Huawei AppGallery screenshots generated with
// DuckCoding gpt-image-2. Frame 1 is generated normally; every later frame is
// an edit of the preceding frame so visual identity remains consistent.
import { promises as fs } from "fs";
import path from "path";
import sharp from "sharp";
import { DUCKCODING_BASE_URL, getImageConfig } from "./ai-config";
import type { ParsedApk } from "./apk-parser";
import type { GeneratedScreenshot } from "./screenshots";

const W = 1080;
const H = 1920;
const FRAME_COUNT = 4;
export type AiProvider = "ai_openai" | "ai_gemini";

export function aiImageModelLabel(): string { return "DuckCoding gpt-image-2"; }

export function screenshotPrompt(appName: string, scene: string, tagline?: string, customPrompt?: string | null): string {
  return `You are an ASO creative director specializing in Huawei AppGallery conversion. Create a polished vertical promotional screenshot for the app/game named "${appName}". The exact name "${appName}" must be clearly and correctly embedded in the visual as the primary brand. Depict this distinct scene: ${scene}. ${tagline ? `Use this benefit as supporting creative direction: "${tagline}". ` : ""}Design for strong Huawei AppGallery click-to-install conversion: instantly understandable value, clear visual hierarchy, premium mobile UI, vivid but coherent colors, one concise benefit-focused message, generous safe margins, and legible text. Use a 9:16 portrait composition with no phone bezel, no store badges, no competitor branding, no watermarks, no ratings, no rankings, and no unverifiable claims. Maintain one reusable campaign identity: identical logo treatment, typography family, color palette, character design, lighting, UI language, and art direction across all four screenshots.${customPrompt?.trim() ? ` Additional factual creative context: ${customPrompt.trim()}.` : ""}`;
}

export function buildScreenshotPrompts(apk: ParsedApk, count: number, taglines: string[], customPrompt?: string | null): string[] {
  const appName = apk.label || apk.packageName || "App";
  const scenes = [
    "the strongest hero or welcome screen that immediately communicates the core experience",
    "the primary feature or core gameplay in action, with a visibly different composition",
    "progress, customization, variety, or a secondary high-value feature",
    "a satisfying result, achievement, transformation, or final call-to-action moment",
  ];
  return scenes.slice(0, Math.min(count, FRAME_COUNT)).map((scene, index) => screenshotPrompt(appName, scene, taglines[index], customPrompt));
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

async function generateFromReference(prompt: string, reference: Buffer): Promise<Buffer> {
  const { apiKey, model, baseURL } = await getImageConfig();
  const form = new FormData();
  form.append("model", model);
  form.append("prompt", `${prompt} Use the attached preceding campaign image strictly as the visual identity reference while creating the new scene.`);
  form.append("image[]", new Blob([new Uint8Array(reference)], { type: "image/png" }), "previous-frame.png");
  form.append("input_fidelity", "high");
  form.append("size", "1024x1536");
  form.append("quality", "high");
  form.append("output_format", "png");
  let response = await fetch(`${baseURL}/images/edits`, { method: "POST", headers: { Authorization: `Bearer ${apiKey}` }, body: form });
  // Compatibility fallback for proxies expecting singular `image`.
  if (!response.ok && response.status === 400) {
    const retry = new FormData();
    for (const [key, value] of form.entries()) if (key !== "image[]") retry.append(key, value);
    retry.append("image", new Blob([new Uint8Array(reference)], { type: "image/png" }), "previous-frame.png");
    response = await fetch(`${baseURL}/images/edits`, { method: "POST", headers: { Authorization: `Bearer ${apiKey}` }, body: retry });
  }
  return imageBytes(response);
}

export interface AiScreenshotsOpts {
  provider: AiProvider;
  count?: number;
  customPrompt?: string | null;
  onProgress?: (msg: string) => Promise<void> | void;
}

export async function generateAiScreenshots(apk: ParsedApk, outDir: string, taglines: string[], opts: AiScreenshotsOpts): Promise<GeneratedScreenshot[]> {
  await fs.mkdir(outDir, { recursive: true });
  const prompts = buildScreenshotPrompts(apk, FRAME_COUNT, taglines, opts.customPrompt);
  const results: GeneratedScreenshot[] = [];
  let reference: Buffer | null = null;

  for (let index = 0; index < prompts.length; index++) {
    try {
      await opts.onProgress?.(`Generating consistent DuckCoding screenshot ${index + 1}/${FRAME_COUNT}`);
      const raw: Buffer = reference
        ? await generateFromReference(prompts[index], reference)
        : await generateFirst(prompts[index]);
      const normalized: Buffer = await sharp(raw).resize(W, H, { fit: "cover", position: "centre" }).png().toBuffer();
      const outPath = path.join(outDir, `ai-${index + 1}.png`);
      await fs.writeFile(outPath, normalized);
      reference = normalized;
      results.push({ path: outPath, width: W, height: H, source: "ai" });
    } catch (error) {
      await opts.onProgress?.(`DuckCoding screenshot ${index + 1} failed: ${(error as Error).message}`);
      // Stop: generating later images without the previous reference would break consistency.
      break;
    }
  }
  return results;
}

export { DUCKCODING_BASE_URL };
