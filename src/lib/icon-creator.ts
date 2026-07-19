import { promises as fs } from "fs";
import path from "path";
import sharp from "sharp";
import { getImageConfig } from "./ai-config";
import { prisma } from "./db";
import { getPromptTemplates, renderPromptTemplate } from "./prompt-templates";

export const ICON_SIZE = 512;
const ICON_STORE_DIR = process.env.ICON_STORE_DIR || path.join(process.cwd(), "uploads", "icons");
const ICON_MAX_BYTES = 10 * 1024 * 1024;

const ICON_CORNER_RADIUS = 108;

function roundedMask(): Buffer {
  return Buffer.from(`<svg width="${ICON_SIZE}" height="${ICON_SIZE}" viewBox="0 0 ${ICON_SIZE} ${ICON_SIZE}"><rect width="${ICON_SIZE}" height="${ICON_SIZE}" rx="${ICON_CORNER_RADIUS}" ry="${ICON_CORNER_RADIUS}" fill="white"/></svg>`);
}

async function normalizeRoundedIcon(source: Buffer): Promise<Buffer> {
  return sharp(source)
    .resize(ICON_SIZE, ICON_SIZE, { fit: "cover", position: "centre" })
    .ensureAlpha()
    .composite([{ input: roundedMask(), blend: "dest-in" }])
    .png()
    .toBuffer();
}

export const ICON_STYLES = [
  { id: "3d-casual", label: "3D Casual", description: "Colorful, rounded, polished mobile-game render with a prominent mascot or hero character" },
  { id: "kids", label: "Kids", description: "Friendly, playful shapes and cheerful primary colors with a visible character mascot" },
  { id: "girly", label: "Girly", description: "Cute, glamorous pink and pastel styling with a clearly visible girl or feminine character" },
  { id: "kawaii", label: "Kawaii", description: "Adorable Japanese-inspired characters and soft colors with an unmistakable mascot" },
  { id: "cartoon", label: "Cartoon", description: "Bold expressive illustrated mascot character and clean outlines" },
  { id: "fantasy", label: "Fantasy", description: "Magical, epic, richly lit fantasy artwork centered on a character hero" },
  { id: "sci-fi", label: "Sci-Fi", description: "Futuristic neon technology with a striking central character or pilot" },
  { id: "pixel-art", label: "Pixel Art", description: "Crisp retro game pixels with a clear character sprite in the composition" },
  { id: "minimal", label: "Minimal", description: "Simple premium symbol with a distinct mascot silhouette and restrained palette" },
  { id: "realistic", label: "Realistic", description: "High-detail cinematic realism focused on one memorable character" },
  { id: "clay", label: "Clay", description: "Handcrafted clay characters with soft studio lighting and a featured mascot" },
  { id: "watercolor", label: "Watercolor", description: "Painterly, whimsical washes with a prominent character subject" },
  { id: "action", label: "Action", description: "Dynamic movement, impact, energy, and bold contrast with a hero character" },
  { id: "puzzle", label: "Puzzle", description: "Smart, satisfying colorful objects and a clear character guide or mascot" },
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
  return normalizeRoundedIcon(source);
}

export async function saveGeneratedIcon(gameName: string, styleId: IconStyleId, image: Buffer, requestId?: string) {
  if (image.length > ICON_MAX_BYTES) throw new Error("Generated image is unexpectedly large.");
  await fs.mkdir(ICON_STORE_DIR, { recursive: true });
  const fileName = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}.png`;
  const filePath = path.join(ICON_STORE_DIR, fileName);
  const normalized = await normalizeRoundedIcon(image);
  await fs.writeFile(filePath, normalized);
  const stat = await fs.stat(filePath);
  return prisma.generatedIcon.create({
    data: {
      requestId,
      gameName,
      style: styleId,
      filePath,
      fileSize: stat.size,
      width: ICON_SIZE,
      height: ICON_SIZE,
    },
  });
}

export async function getGeneratedIconByRequestId(requestId: string) {
  return prisma.generatedIcon.findUnique({ where: { requestId } });
}

export async function getGeneratedIconRecord(id: string) {
  return prisma.generatedIcon.findUnique({ where: { id } });
}

export async function listGeneratedIcons() {
  return prisma.generatedIcon.findMany({ orderBy: { createdAt: "desc" }, take: 100 });
}
