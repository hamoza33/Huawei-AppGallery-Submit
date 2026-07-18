import { NextResponse } from "next/server";
import { z } from "zod";
import { getAppsAdsSettings, saveAppsAdsSettings, AD_UNIT_TYPES } from "@/lib/apps-ads/settings";

export const runtime = "nodejs";

const SettingsSchema = z.object({
  fingerprint: z.string().min(1).optional(),
  texts: z.record(z.string()).optional(),
  rewardItem: z.string().min(1).optional(),
  rewardQuantity: z.string().min(1).optional(),
  rewardOrientation: z.enum(["Portrait", "Landscape"]).optional(),
  rewardBonusDisplay: z.enum(["yes", "no"]).optional(),
});

export async function GET() {
  return NextResponse.json(await getAppsAdsSettings());
}

export async function POST(req: Request) {
  const body = SettingsSchema.parse(await req.json());
  const texts = body.texts
    ? Object.fromEntries(AD_UNIT_TYPES.map((type) => [type, body.texts?.[type] || ""]))
    : undefined;
  return NextResponse.json(await saveAppsAdsSettings({
    fingerprint: body.fingerprint,
    texts: texts as any,
    rewardItem: body.rewardItem,
    rewardQuantity: body.rewardQuantity,
    rewardOrientation: body.rewardOrientation,
    rewardBonusDisplay: body.rewardBonusDisplay,
  }));
}
