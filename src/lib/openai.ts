import OpenAI from "openai";
import { getRuntimeCredentials } from "./credentials";

export async function getOpenAI(): Promise<OpenAI> {
  const apiKey = (await getRuntimeCredentials()).openaiApiKey;
  if (!apiKey) throw new Error("OPENAI_API_KEY is not configured");
  return new OpenAI({ apiKey });
}

export async function getOpenAIModels(): Promise<{ text: string; image: string }> {
  const runtime = await getRuntimeCredentials();
  return {
    text: runtime.openaiModel || "gpt-4o",
    image: runtime.openaiImageModel || "dall-e-3",
  };
}
