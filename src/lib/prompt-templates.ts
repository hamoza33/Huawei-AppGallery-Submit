import { getSetting } from "./settings";

export const PROMPT_KEYS = {
  description: "ai.prompt.description",
  shortDescription: "ai.prompt.shortDescription",
  screenshots: "ai.prompt.screenshots",
  iconCreator: "ai.prompt.iconCreator",
} as const;

export type PromptKind = keyof typeof PROMPT_KEYS;

export const DEFAULT_PROMPT_TEMPLATES: Record<PromptKind, string> = {
  description: `You are an ASO professional writer specializing in Huawei AppGallery. Write the full store description for the app/game named "{appName}" in {locale}. The finished description MUST be between 4,500 and 5,500 characters, inclusive, counting spaces and punctuation. Never exceed 5,500 characters; this safety margin prevents longer translations from exceeding Huawei's 8,000-character platform limit. Build a natural, persuasive, policy-compliant listing designed to maximize qualified installs on Huawei AppGallery. Use relevant high-search discovery terms, semantic keyword variations, and specific long-tail keywords naturally throughout the copy, without keyword stuffing. Put the exact app/game name "{appName}" near the beginning and repeat it naturally where useful. Explain the audience, use cases, core experience, benefits, features, progression or workflow, customization, ease of use, and reasons to return. Use scannable sections and feature bullets, but return plain text without Markdown headings or unsupported claims. Never claim rankings, guaranteed outcomes, or facts not supported by the supplied app information. Never mention Google Play, Apple App Store, or competitors. Do not invent online, multiplayer, rewards, purchases, privacy, or device features. Return only the description text and verify its character count before responding.`,
  shortDescription: `Write one Huawei AppGallery short description for "{appName}" in {locale}. STRICT LIMIT: the final text must contain no more than 80 characters including spaces and punctuation. Target 65–80 characters where the language permits. Include the exact app/game name "{appName}" when it fits naturally, communicate the strongest discoverable benefit, and use one relevant ASO search phrase without keyword stuffing. No emojis, hashtags, rankings, unverifiable claims, competitor names, quotation marks, or trailing explanation. Return only the short description.`,
  screenshots: `You are an ASO creative director specializing in Huawei AppGallery conversion. Create a polished vertical promotional screenshot for the app/game named "{appName}". The exact name "{appName}" must be clearly and correctly embedded in the visual as the primary brand. Depict ONLY this distinct concept and activity: {scene}. {tagline} Preserve the exact same main character identity across the four-image campaign—same face, facial proportions, eye shape and color, nose, lips, skin tone, age, and recognizable identity. Treat any attached reference as an identity reference, not as a composition to copy. Every frame MUST otherwise be visibly different: a new activity, pose, outfit or styling state, environment, camera angle, props, UI choices, and composition. Do not reuse the previous frame's dress, pose, background, layout, or final-reveal concept unless the requested scene explicitly requires it. Show the requested action in progress rather than presenting every image as an already-completed glamour portrait. Design for strong Huawei AppGallery click-to-install conversion: instantly understandable value, clear visual hierarchy, premium mobile UI, vivid but coherent campaign colors, one concise benefit-focused message, generous safe margins, and legible text. Use a 9:16 portrait composition with no phone bezel, no store badges, no competitor branding, no watermarks, no ratings, no rankings, and no unverifiable claims. Keep the same logo treatment, typography family, broad color palette, UI language, and art direction across all four screenshots while changing the concept decisively. {customContext}`,
  iconCreator: `Create one premium mobile game app icon for the game named "{appName}" in this selected visual style: {style}. The icon MUST feature one prominent, visible character or mascot as the central subject with an instantly readable face/body silhouette; do not make only objects, letters, scenery, or abstract symbols. If the selected style is girly, cute, makeover, princess, fashion, salon, pastel, or otherwise feminine, the central subject MUST visibly be a girl or feminine character appropriate to the theme. Make it a square, edge-to-edge composition with a strong silhouette, vivid harmonious colors, dimensional lighting, and high contrast that remains legible at thumbnail size. Convey the likely game fantasy through the name and selected style without inventing brands or copyrighted characters. Keep important details away from the corners so the icon works with rounded launcher masks. Do not include a phone frame, app-store badge, watermark, border, tiny UI, rating, ranking, or marketing caption. Do not render any text or letters—the game name is creative context only. Fill the entire canvas and return only the finished icon artwork.`,
};

export const PROMPT_PLACEHOLDERS: Record<PromptKind, string[]> = {
  description: ["{appName}", "{locale}"],
  shortDescription: ["{appName}", "{locale}"],
  screenshots: ["{appName}", "{scene}", "{tagline}", "{customContext}"],
  iconCreator: ["{appName}", "{style}"],
};

export async function getPromptTemplates(): Promise<Record<PromptKind, string>> {
  const kinds = Object.keys(PROMPT_KEYS) as PromptKind[];
  const values = await Promise.all(kinds.map((kind) => getSetting(PROMPT_KEYS[kind])));
  return Object.fromEntries(kinds.map((kind, index) => [kind, values[index]?.trim() || DEFAULT_PROMPT_TEMPLATES[kind]])) as Record<PromptKind, string>;
}

export async function getPromptSettingsView() {
  const kinds = Object.keys(PROMPT_KEYS) as PromptKind[];
  const stored = await Promise.all(kinds.map((kind) => getSetting(PROMPT_KEYS[kind])));
  return {
    prompts: Object.fromEntries(kinds.map((kind, index) => [kind, stored[index]?.trim() || DEFAULT_PROMPT_TEMPLATES[kind]])) as Record<PromptKind, string>,
    promptDefaults: DEFAULT_PROMPT_TEMPLATES,
    promptCustom: Object.fromEntries(kinds.map((kind, index) => [kind, !!stored[index]?.trim()])) as Record<PromptKind, boolean>,
    promptPlaceholders: PROMPT_PLACEHOLDERS,
  };
}

export function validatePromptTemplate(kind: PromptKind, template: string): string | null {
  if (!template.trim()) return "Prompt cannot be empty.";
  if (template.length > 12_000) return "Prompt cannot exceed 12,000 characters.";
  if (!template.includes("{appName}")) return "The {appName} placeholder is required so every generated asset uses the uploaded app/game name.";
  return null;
}

export function renderPromptTemplate(template: string, values: Record<string, string | null | undefined>): string {
  return template.replace(/\{(appName|locale|scene|tagline|customContext|style)\}/g, (_match, key: string) => values[key]?.trim() || "").replace(/[ \t]+\n/g, "\n").replace(/ {2,}/g, " ").trim();
}
