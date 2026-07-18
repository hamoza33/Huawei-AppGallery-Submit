import sharp from "sharp";
import { getImageConfig } from "./ai-config";
import { getPromptTemplates, renderPromptTemplate } from "./prompt-templates";

export const ICON_SIZE = 512;

export const ICON_STYLES = [
  { id: "3d-casual", label: "3D Casual", description: "Colorful, rounded, polished mobile-game render" },
  { id: "kids", label: "Kids", description: "Friendly, playful shapes and cheerful primary colors" },
  { id: "girly", label: "Girly", description: "Cute, glamorous pink and pastel styling with sparkle" },
  { id: "kawaii", label: "Kawaii", description: "Adorable Japanese-inspired characters and soft colors" },
  { id: "cartoon", label: "Cartoon", description: "Bold expressive illustrated mascot and clean outlines" },
  { id: "fantasy", label: "Fantasy", description: "Magical, epic, richly lit fantasy artwork" },
  { id: "sci-fi", label: "Sci-Fi", description: "Futuristic neon technology and cinematic lighting" },
  { id: "pixel-art", label: "Pixel Art", description: "Crisp retro game pixels with a modern composition" },
  { id: "minimal", label: "Minimal", description: "Simple premium symbol, restrained palette, lots of clarity" },
  { id: "realistic", label: "Realistic", description: "High-detail cinematic realism and dramatic focus" },
  { id: "clay", label: "Clay", description: "Handcrafted clay characters with soft studio lighting" },
  { id: "watercolor", label: "Watercolor", description: "Painterly, whimsical washes and textured edges" },
  { id: "action", label: "Action", description: "Dynamic movement, impact, energy, and bold contrast" },
  { id: "puzzle", label: "Puzzle", description: "Smart, satisfying colorful objects and visual logic" },
] as const;

export type IconStyleId = (typeof ICON_STYLES)[number]["id"];

export function validateGameName(value: unknown): string {
  if (typeof value !== "string") throw new Error("Game name is required.");
  const name = value.trim().replace(/\s+/g, " ");
  if (!name) throw new Error("Game name is required.");
  if (name.length < 2) throw new Error("Game name must contain at least 2 characters.");
  if (name.length > 80) throw new Error("Game name cannot exceed 80 characters.");
  if (/[\u0000-\u001f\u007f]/.test(name)) throw new Error("Game name contains unsupported characters.");
  return name;
}

export function getIconStyle(value: unknown) {
  if (typeof value !== "string") throw new Error("Choose an icon style.");
  const style = ICON_STYLES.find((item) => item.id === value);
  if (!style) throw new Error("Choose a valid icon style.");
  return style;
}

interface ImageResponse { data?: Array<{ b64_json?: string; url?: string }> }

async function readGeneratedImage(response: Response): Promise<Buffer> {
  const text = await response.text();
  if (!response.ok) {
    let detail = "";
    try {
      const parsed = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
      detail = typeof parsed.error === "string" ? parsed.error : parsed.error?.message || parsed.message || "";
    } catch { /* Never echo an arbitrary upstream response. */ }
    throw new Error(`Image generation failed${detail ? `: ${detail.slice(0, 240)}` : ` (HTTP ${response.status})`}.`);
  }
  let json: ImageResponse;
  try { json = JSON.parse(text) as ImageResponse; }
  catch { throw new Error("The image provider returned an invalid response."); }
  const item = json.data?.[0];
  if (item?.b64_json) return Buffer.from(item.b64_json, "base64");
  if (item?.url) {
    const download = await fetch(item.url);
    if (!download.ok) throw new Error("The generated image could not be downloaded.");
    return Buffer.from(await download.arrayBuffer());
  }
  throw new Error("The image provider returned no image data.");
}

export async function generateGameIcon(gameName: string, styleId: IconStyleId): Promise<Buffer> {
  const style = getIconStyle(styleId);
  const [config, templates] = await Promise.all([getImageConfig(), getPromptTemplates()]);
  const prompt = renderPromptTemplate(templates.iconCreator, {
    appName: gameName,
    style: `${style.label} — ${style.description}`,
  });
  const response = await fetch(`${config.baseURL}/images/generations`, {
    method: "POST",
    headers: { Authorization: `Bearer ${config.apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: config.model,
      prompt,
      n: 1,
      size: "1024x1024",
      quality: "high",
      output_format: "png",
    }),
  });
  const source = await readGeneratedImage(response);
  return sharp(source)
    .resize(ICON_SIZE, ICON_SIZE, { fit: "cover", position: "centre" })
    .png()
    .toBuffer();
}
