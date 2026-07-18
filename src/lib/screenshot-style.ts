import { getSettings, setSetting } from "./settings";

export const SCREENSHOT_STYLE_KEYS = {
  preset: "screenshots.style.preset",
  customPrompt: "screenshots.style.customPrompt",
} as const;

export const DEFAULT_SCREENSHOT_STYLE_ID = "polished-gameplay";

export const SCREENSHOT_STYLE_PRESETS = [
  {
    id: "polished-gameplay",
    name: "Polished gameplay",
    description: "Premium, colorful store artwork that keeps the app action and UI easy to understand.",
    prompt: "Create polished, high-converting mobile store artwork with vibrant but balanced color, clear visual hierarchy, believable in-app UI, crisp lighting, and an immediately understandable gameplay or feature action. Keep it premium rather than cluttered.",
  },
  {
    id: "clean-minimal",
    name: "Clean & minimal",
    description: "Bright, restrained compositions with generous breathing room and a modern product feel.",
    prompt: "Use a clean modern art direction with generous negative space, a restrained harmonious palette, soft studio lighting, simple backgrounds, crisp UI, and one unmistakable focal action. Avoid visual clutter and excessive decoration.",
  },
  {
    id: "bold-arcade",
    name: "Bold arcade",
    description: "Energetic, saturated, high-contrast scenes suited to casual and action games.",
    prompt: "Use energetic arcade advertising art direction: saturated colors, strong contrast, dynamic camera angles, expressive action, punchy lighting, and bold depth. Keep the scene readable on a phone and do not overload it with effects.",
  },
  {
    id: "luxury-editorial",
    name: "Luxury editorial",
    description: "Elegant fashion/editorial lighting, refined palettes, and premium presentation.",
    prompt: "Use refined luxury editorial art direction with elegant composition, sophisticated color harmony, premium materials, flattering cinematic studio lighting, tasteful detail, and fashion-campaign polish. Avoid cheap-looking gradients or noisy decoration.",
  },
  {
    id: "cozy-playful",
    name: "Cozy & playful",
    description: "Friendly rounded shapes, warm light, and approachable family-safe charm.",
    prompt: "Use a cozy playful art direction with warm inviting light, friendly rounded forms, cheerful color, approachable expressions, soft tactile detail, and family-safe charm. Keep the core app action clear and avoid a childish cluttered layout.",
  },
  {
    id: "cinematic-3d",
    name: "Cinematic 3D",
    description: "Dramatic depth and lighting with polished 3D promotional rendering.",
    prompt: "Use cinematic high-end 3D promotional art direction with dramatic depth, dimensional lighting, polished materials, strong foreground-background separation, and a clear hero action. Preserve readable app UI and avoid turning the frame into a movie poster.",
  },
  {
    id: "custom",
    name: "Custom style",
    description: "Use only your editable style direction below.",
    prompt: "",
  },
] as const;

export type ScreenshotStyleId = (typeof SCREENSHOT_STYLE_PRESETS)[number]["id"];

export interface ScreenshotStyleSelection {
  id: ScreenshotStyleId;
  name: string;
  prompt: string;
  customPrompt: string;
  source: "database" | "environment" | "default";
}

function isStyleId(value: string | undefined): value is ScreenshotStyleId {
  return SCREENSHOT_STYLE_PRESETS.some((preset) => preset.id === value);
}

export async function resolveScreenshotStyle(): Promise<ScreenshotStyleSelection> {
  const settings = await getSettings(Object.values(SCREENSHOT_STYLE_KEYS));
  const dbPreset = settings[SCREENSHOT_STYLE_KEYS.preset]?.trim();
  const envPreset = process.env.SCREENSHOT_STYLE?.trim();
  const id = isStyleId(dbPreset)
    ? dbPreset
    : isStyleId(envPreset)
      ? envPreset
      : DEFAULT_SCREENSHOT_STYLE_ID;
  const preset = SCREENSHOT_STYLE_PRESETS.find((item) => item.id === id)!;
  const dbCustom = settings[SCREENSHOT_STYLE_KEYS.customPrompt];
  const customPrompt = dbCustom !== undefined
    ? dbCustom.trim()
    : (process.env.SCREENSHOT_STYLE_PROMPT ?? "").trim();
  const prompt = [preset.prompt, customPrompt].filter(Boolean).join("\n\n");
  const source = isStyleId(dbPreset)
    ? "database"
    : isStyleId(envPreset) || (dbCustom === undefined && !!process.env.SCREENSHOT_STYLE_PROMPT?.trim())
      ? "environment"
      : "default";
  return { id, name: preset.name, prompt, customPrompt, source };
}

export async function saveScreenshotStyle(id: string, customPrompt: string): Promise<void> {
  if (!isStyleId(id)) throw new Error("Unknown screenshot style");
  if (customPrompt.length > 4000) throw new Error("Custom style direction must be 4,000 characters or fewer");
  await Promise.all([
    setSetting(SCREENSHOT_STYLE_KEYS.preset, id),
    setSetting(SCREENSHOT_STYLE_KEYS.customPrompt, customPrompt.trim()),
  ]);
}

export async function getScreenshotStyleView() {
  const selected = await resolveScreenshotStyle();
  return {
    presets: SCREENSHOT_STYLE_PRESETS,
    selectedId: selected.id,
    customPrompt: selected.customPrompt,
    source: selected.source,
  };
}
