// DuckCoding AI configuration. DuckCoding exposes an OpenAI-compatible API.
import OpenAI from "openai";
import { getSetting, getSettingOrEnv } from "./settings";
import { getPromptSettingsView } from "./prompt-templates";

export type TextProvider = "duckcoding";
export type ImageProvider = "duckcoding";

export const DUCKCODING_BASE_URL = "https://api.duckcoding.ai/v1";

export const SK = {
  textProvider: "ai.text.provider",
  textModel: "ai.text.model",
  imageProvider: "ai.image.provider",
  imageModel: "ai.image.model",
  keyDuckcodingText: "ai.key.duckcoding.text",
  keyDuckcodingImage: "ai.key.duckcoding.image",
} as const;

export const DEFAULT_TEXT_MODEL = "gpt-5.6-sol-high";
export const DEFAULT_IMAGE_MODEL = "gpt-image-2";
export const TEXT_MODELS = { duckcoding: [DEFAULT_TEXT_MODEL] } as const;
export const IMAGE_MODELS = { duckcoding: [DEFAULT_IMAGE_MODEL] } as const;
export const PROVIDER_LABELS = { duckcoding: "DuckCoding (OpenAI-compatible)" } as const;

export async function getDuckcodingTextKey(): Promise<string | null> {
  return getSettingOrEnv(SK.keyDuckcodingText, "DUCKCODING_TEXT_API_KEY");
}

export async function getDuckcodingImageKey(): Promise<string | null> {
  return getSettingOrEnv(SK.keyDuckcodingImage, "DUCKCODING_IMAGE_API_KEY");
}

export interface TextClient {
  client: OpenAI;
  model: string;
  provider: TextProvider;
}

export async function getTextClient(): Promise<TextClient> {
  const model = (await getSetting(SK.textModel))?.trim() || DEFAULT_TEXT_MODEL;
  const apiKey = await getDuckcodingTextKey();
  if (!apiKey) {
    throw new Error("No DuckCoding text API key configured. Add it in Settings or set DUCKCODING_TEXT_API_KEY.");
  }
  return {
    client: new OpenAI({ apiKey, baseURL: DUCKCODING_BASE_URL }),
    model,
    provider: "duckcoding",
  };
}

export interface ImageConfig {
  provider: ImageProvider;
  model: string;
  apiKey: string;
  baseURL: string;
}

export async function getImageConfig(): Promise<ImageConfig> {
  const model = (await getSetting(SK.imageModel))?.trim() || DEFAULT_IMAGE_MODEL;
  const apiKey = await getDuckcodingImageKey();
  if (!apiKey) {
    throw new Error("No DuckCoding image API key configured. Add it in Settings or set DUCKCODING_IMAGE_API_KEY.");
  }
  return { provider: "duckcoding", model, apiKey, baseURL: DUCKCODING_BASE_URL };
}

export async function getAiSettingsView() {
  const [textModel, imageModel, textDbKey, imageDbKey, promptSettings] = await Promise.all([
    getSetting(SK.textModel),
    getSetting(SK.imageModel),
    getSetting(SK.keyDuckcodingText),
    getSetting(SK.keyDuckcodingImage),
    getPromptSettingsView(),
  ]);
  return {
    textProvider: "duckcoding" as const,
    textModel: textModel || DEFAULT_TEXT_MODEL,
    imageProvider: "duckcoding" as const,
    imageModel: imageModel || DEFAULT_IMAGE_MODEL,
    textModels: TEXT_MODELS,
    imageModels: IMAGE_MODELS,
    providerLabels: PROVIDER_LABELS,
    keyState: {
      text: { fromDb: !!textDbKey, fromEnv: !!process.env.DUCKCODING_TEXT_API_KEY },
      image: { fromDb: !!imageDbKey, fromEnv: !!process.env.DUCKCODING_IMAGE_API_KEY },
    },
    ...promptSettings,
  };
}
