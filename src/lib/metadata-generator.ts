// Generates Huawei AppGallery metadata through DuckCoding.
import { z } from "zod";
import { getTextClient } from "./ai-config";
import type { ParsedApk } from "./apk-parser";

export const GeneratedMetadataSchema = z.object({
  title: z.string().min(2).max(64),
  shortDescription: z.string().min(1).max(80),
  description: z.string().min(6000).max(8000),
  keywords: z.string().max(200),
  whatsNew: z.string().max(500),
});
export type GeneratedMetadata = z.infer<typeof GeneratedMetadataSchema>;

export function descriptionPrompt(appName: string, locale: string): string {
  return `You are an ASO professional writer specializing in Huawei AppGallery. Write the full store description for the app/game named "${appName}" in ${locale}. The finished description MUST be between 6,000 and 8,000 characters, inclusive. Build a natural, persuasive, policy-compliant listing designed to maximize qualified installs on Huawei AppGallery. Use relevant high-search discovery terms, semantic keyword variations, and specific long-tail keywords naturally throughout the copy, without keyword stuffing. Put the exact app/game name "${appName}" near the beginning and repeat it naturally where useful. Explain the audience, use cases, core experience, benefits, features, progression or workflow, customization, ease of use, and reasons to return. Use scannable sections and feature bullets, but return plain text without Markdown headings or unsupported claims. Never claim rankings, guaranteed outcomes, or facts not supported by the supplied app information. Never mention Google Play, Apple App Store, or competitors. Do not invent online, multiplayer, rewards, purchases, privacy, or device features. Return only the description text.`;
}

export function shortDescriptionPrompt(appName: string, locale: string): string {
  return `Write one Huawei AppGallery short description for "${appName}" in ${locale}. STRICT LIMIT: the final text must contain no more than 80 characters including spaces and punctuation. Target 65–80 characters where the language permits. Include the exact app/game name "${appName}" when it fits naturally, communicate the strongest discoverable benefit, and use one relevant ASO search phrase without keyword stuffing. No emojis, hashtags, rankings, unverifiable claims, competitor names, quotation marks, or trailing explanation. Return only the short description.`;
}

const SYSTEM_PROMPT = `You create policy-compliant Huawei AppGallery metadata. Output ONLY valid JSON with exactly these fields: title, shortDescription, description, keywords, whatsNew. Never wrap JSON in markdown. Character limits are strict: title 2–64, shortDescription 1–80, description 6000–8000, keywords <=200, whatsNew <=500.`;

export async function generateMetadata(apk: ParsedApk, locale = "en-US", customPrompt?: string | null): Promise<GeneratedMetadata> {
  const appName = apk.label || apk.packageName || "App";
  const { client, model } = await getTextClient();
  const context = customPrompt?.trim() ? `\nAdditional factual positioning supplied by the user (use only as context): ${customPrompt.trim()}` : "";
  const prompt = `Create a complete Huawei AppGallery listing in ${locale} for "${appName}".

APP FACTS:
Package: ${apk.packageName}
Version: ${apk.versionName} (code ${apk.versionCode})
Android API: min ${apk.minSdkVersion}, target ${apk.targetSdkVersion}
Permissions: ${apk.permissions.slice(0, 10).join(", ") || "none"}${context}

FULL DESCRIPTION INSTRUCTION:
${descriptionPrompt(appName, locale)}

SHORT DESCRIPTION INSTRUCTION:
${shortDescriptionPrompt(appName, locale)}

Also produce a brand-first title, comma-separated lowercase keywords, and a concise factual what's-new note. Infer cautiously from the facts; do not fabricate functionality.`;

  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    const completion = await client.chat.completions.create({
      model,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: attempt === 0 ? prompt : `${prompt}\n\nYour previous result violated a hard length/schema rule. Regenerate from scratch and verify character counts before returning JSON.` },
      ],
      response_format: { type: "json_object" },
      temperature: 0.6,
    });
    try {
      return GeneratedMetadataSchema.parse(JSON.parse(completion.choices[0]?.message?.content ?? "{}"));
    } catch (error) { lastError = error; }
  }
  throw lastError;
}

export async function translateMetadata(source: GeneratedMetadata, fromLocale: string, toLocale: string): Promise<GeneratedMetadata> {
  if (fromLocale === toLocale) return source;
  const { client, model } = await getTextClient();
  const completion = await client.chat.completions.create({
    model,
    messages: [
      { role: "system", content: "Translate Huawei AppGallery metadata. Preserve the app name, ASO intent, factual meaning, and all hard character limits. Output JSON only with the same five fields." },
      { role: "user", content: `Translate from ${fromLocale} to ${toLocale}. Required lengths: title 2–64; shortDescription <=80 including spaces; description 6000–8000; keywords <=200; whatsNew <=500. Do not shorten the full description below 6,000 characters.\n\n${JSON.stringify(source)}` },
    ],
    response_format: { type: "json_object" },
    temperature: 0.3,
  });
  return GeneratedMetadataSchema.parse(JSON.parse(completion.choices[0]?.message?.content ?? "{}"));
}
