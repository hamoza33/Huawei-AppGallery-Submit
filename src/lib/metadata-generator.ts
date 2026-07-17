// Generates Huawei AppGallery metadata through DuckCoding.
import { z } from "zod";
import { getTextClient } from "./ai-config";
import { getPromptTemplates, renderPromptTemplate } from "./prompt-templates";
import type { ParsedApk } from "./apk-parser";

export const GeneratedMetadataSchema = z.object({
  title: z.string().min(1).max(65),
  shortDescription: z.string().min(1).max(80),
  description: z.string().min(4500).max(5500),
  keywords: z.string().max(200),
  whatsNew: z.string().max(500),
});
export type GeneratedMetadata = z.infer<typeof GeneratedMetadataSchema>;

const DESCRIPTION_MIN = 4500;
const DESCRIPTION_MAX = 5500;

// Models occasionally disregard exact character ceilings. Keep the prompt and
// retries, but enforce the Huawei-safe maximum deterministically before schema
// validation. Prefer ending at a sentence; fall back to a word boundary.
export function normalizeDescriptionLength(description: string): string {
  const value = description.trim();
  if (value.length <= DESCRIPTION_MAX) return value;
  const window = value.slice(0, DESCRIPTION_MAX + 1);
  const minimumBoundary = Math.max(DESCRIPTION_MIN, DESCRIPTION_MAX - 500);
  const sentenceMatches = [...window.matchAll(/[.!?。！？](?=\s|$)/gu)];
  const sentenceEnd = sentenceMatches.map((match) => (match.index ?? 0) + match[0].length).filter((end) => end >= minimumBoundary && end <= DESCRIPTION_MAX).pop();
  if (sentenceEnd) return window.slice(0, sentenceEnd).trim();
  const wordEnd = window.slice(0, DESCRIPTION_MAX + 1).search(/\s+\S*$/u);
  const end = wordEnd >= minimumBoundary ? wordEnd : DESCRIPTION_MAX;
  return window.slice(0, end).trim();
}

function parseGeneratedMetadata(content: string, exactTitle?: string): GeneratedMetadata {
  const parsed = JSON.parse(content) as Record<string, unknown>;
  if (exactTitle !== undefined) parsed.title = exactTitle.slice(0, 65);
  else if (typeof parsed.title === "string") parsed.title = parsed.title.slice(0, 65);
  if (typeof parsed.description === "string") parsed.description = normalizeDescriptionLength(parsed.description);
  return GeneratedMetadataSchema.parse(parsed);
}

export function descriptionPrompt(appName: string, locale: string, template: string): string {
  return renderPromptTemplate(template, { appName, locale });
}

export function shortDescriptionPrompt(appName: string, locale: string, template: string): string {
  return renderPromptTemplate(template, { appName, locale });
}

const SYSTEM_PROMPT = `You create policy-compliant Huawei AppGallery metadata. Output ONLY valid JSON with exactly these fields: title, shortDescription, description, keywords, whatsNew. Never wrap JSON in markdown. Character limits are strict: title 1–65, shortDescription 1–80, description 4500–5500, keywords <=200, whatsNew <=500.`;

export async function generateMetadata(apk: ParsedApk, locale = "en-US", customPrompt?: string | null): Promise<GeneratedMetadata> {
  const appName = apk.label || apk.packageName || "App";
  const [{ client, model }, templates] = await Promise.all([getTextClient(), getPromptTemplates()]);
  const context = customPrompt?.trim() ? `\nAdditional factual positioning supplied by the user (use only as context): ${customPrompt.trim()}` : "";
  const prompt = `Create a complete Huawei AppGallery listing in ${locale} for "${appName}".

APP FACTS:
Package: ${apk.packageName}
Version: ${apk.versionName} (code ${apk.versionCode})
Android API: min ${apk.minSdkVersion}, target ${apk.targetSdkVersion}
Permissions: ${apk.permissions.slice(0, 10).join(", ") || "none"}${context}

FULL DESCRIPTION INSTRUCTION:
${descriptionPrompt(appName, locale, templates.description)}

SHORT DESCRIPTION INSTRUCTION:
${shortDescriptionPrompt(appName, locale, templates.shortDescription)}

Also produce a brand-first title, comma-separated lowercase keywords, and a concise factual what's-new note. Infer cautiously from the facts; do not fabricate functionality.`;

  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    const completion = await client.chat.completions.create({
      model,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: attempt === 0 ? prompt : `${prompt}\n\nYour previous result violated a hard length/schema rule. Regenerate from scratch and count every Unicode character, including spaces and punctuation. The description MUST be between 4,500 and 5,500 characters, never longer than 5,500. Verify every field before returning JSON.` },
      ],
      response_format: { type: "json_object" },
      temperature: 0.6,
    });
    try {
      return parseGeneratedMetadata(completion.choices[0]?.message?.content ?? "{}", appName);
    } catch (error) { lastError = error; }
  }
  throw lastError;
}

export async function translateMetadata(source: GeneratedMetadata, fromLocale: string, toLocale: string): Promise<GeneratedMetadata> {
  if (fromLocale === toLocale) return source;
  const { client, model } = await getTextClient();
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    const completion = await client.chat.completions.create({
      model,
      messages: [
        { role: "system", content: "Translate Huawei AppGallery metadata. Preserve the app identity, ASO intent, and factual meaning. Localize the title naturally for the target language without adding keyword-stuffed subtitles. Output JSON only with the same five fields. Hard limits: translated title 1–65; shortDescription 1–80; description 4,500–5,500 Unicode characters; keywords <=200; whatsNew <=500." },
        { role: "user", content: `Translate from ${fromLocale} to ${toLocale}. The translated description MUST be 4,500–5,500 characters including spaces and punctuation. Adapt the wording naturally to fit this range; never exceed 5,500. Count characters before responding. Keep the short description at 80 characters or fewer. ${attempt ? "The previous translation failed a hard length/schema check; regenerate it from scratch and verify every limit." : ""}\n\n${JSON.stringify(source)}` },
      ],
      response_format: { type: "json_object" },
      temperature: 0.3,
    });
    try {
      return parseGeneratedMetadata(completion.choices[0]?.message?.content ?? "{}");
    } catch (error) { lastError = error; }
  }
  throw lastError;
}
