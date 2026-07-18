import { getSettings, setSetting } from "@/lib/settings";

export const APPS_ADS_FINGERPRINT_KEY = "appsAds.fingerprint";
export const APPS_ADS_TEXT_PREFIX = "appsAds.text.";
export const APPS_ADS_REWARD_ITEM_KEY = "appsAds.reward.item";
export const APPS_ADS_REWARD_QUANTITY_KEY = "appsAds.reward.quantity";
export const APPS_ADS_REWARD_ORIENTATION_KEY = "appsAds.reward.orientation";
export const APPS_ADS_REWARD_BONUS_DISPLAY_KEY = "appsAds.reward.bonusDisplay";

// This order is intentional: it is the creation, display, and export order.
export const AD_UNIT_TYPES = ["Banner", "Interstitial", "Rewarded", "Splash", "Native", "Roll"] as const;
export type AdUnitType = (typeof AD_UNIT_TYPES)[number];
export type RewardOrientation = "Portrait" | "Landscape";
export type RewardBonusDisplay = "yes" | "no";

export interface AppsAdsSettings {
  fingerprint: string;
  texts: Record<AdUnitType, string>;
  rewardItem: string;
  rewardQuantity: string;
  rewardOrientation: RewardOrientation;
  rewardBonusDisplay: RewardBonusDisplay;
}

export const DEFAULT_APPS_ADS_FINGERPRINT = "04:C3:7D:F3:0E:61:FF:FF:C5:1B:2B:46:CD:6D:8A:D1:99:CB:36:F3:71:0A:E0:9F:57:61:33:77:EA:3B:16:17";

export const DEFAULT_APPS_ADS_TEXTS: Record<AdUnitType, string> = {
  Banner: "Banner ad displayed during regular gameplay.",
  Interstitial: "Interstitial ad shown between game levels.",
  Rewarded: "Rewarded video ad shown when users choose to earn an in-game reward.",
  Splash: "Full-screen splash ad shown when the app starts.",
  Native: "Native ad integrated into the app content feed.",
  Roll: "Roll ad shown as a video placement during gameplay transitions.",
};
export const DEFAULT_REWARD_ITEM = "In-game reward";
export const DEFAULT_REWARD_QUANTITY = "1";
export const DEFAULT_REWARD_ORIENTATION: RewardOrientation = "Portrait";
export const DEFAULT_REWARD_BONUS_DISPLAY: RewardBonusDisplay = "no";

function textKey(type: AdUnitType) {
  return `${APPS_ADS_TEXT_PREFIX}${type}`;
}

export async function getAppsAdsSettings(): Promise<AppsAdsSettings> {
  const keys = [
    APPS_ADS_FINGERPRINT_KEY,
    APPS_ADS_REWARD_ITEM_KEY,
    APPS_ADS_REWARD_QUANTITY_KEY,
    APPS_ADS_REWARD_ORIENTATION_KEY,
    APPS_ADS_REWARD_BONUS_DISPLAY_KEY,
    ...AD_UNIT_TYPES.map(textKey),
  ];
  const rows = await getSettings(keys);
  const orientation = rows[APPS_ADS_REWARD_ORIENTATION_KEY];
  const bonusDisplay = rows[APPS_ADS_REWARD_BONUS_DISPLAY_KEY];
  return {
    fingerprint: rows[APPS_ADS_FINGERPRINT_KEY] || DEFAULT_APPS_ADS_FINGERPRINT,
    rewardItem: rows[APPS_ADS_REWARD_ITEM_KEY] || DEFAULT_REWARD_ITEM,
    rewardQuantity: rows[APPS_ADS_REWARD_QUANTITY_KEY] || DEFAULT_REWARD_QUANTITY,
    rewardOrientation: orientation === "Landscape" ? "Landscape" : DEFAULT_REWARD_ORIENTATION,
    rewardBonusDisplay: bonusDisplay === "yes" ? "yes" : DEFAULT_REWARD_BONUS_DISPLAY,
    texts: Object.fromEntries(
      AD_UNIT_TYPES.map((type) => [type, rows[textKey(type)] || DEFAULT_APPS_ADS_TEXTS[type]]),
    ) as Record<AdUnitType, string>,
  };
}

export async function saveAppsAdsSettings(input: Partial<AppsAdsSettings>) {
  if (typeof input.fingerprint === "string" && input.fingerprint.trim()) await setSetting(APPS_ADS_FINGERPRINT_KEY, input.fingerprint.trim());
  if (typeof input.rewardItem === "string" && input.rewardItem.trim()) await setSetting(APPS_ADS_REWARD_ITEM_KEY, input.rewardItem.trim());
  if (typeof input.rewardQuantity === "string" && input.rewardQuantity.trim()) await setSetting(APPS_ADS_REWARD_QUANTITY_KEY, input.rewardQuantity.trim());
  if (input.rewardOrientation === "Portrait" || input.rewardOrientation === "Landscape") await setSetting(APPS_ADS_REWARD_ORIENTATION_KEY, input.rewardOrientation);
  if (input.rewardBonusDisplay === "yes" || input.rewardBonusDisplay === "no") await setSetting(APPS_ADS_REWARD_BONUS_DISPLAY_KEY, input.rewardBonusDisplay);
  if (input.texts) {
    for (const type of AD_UNIT_TYPES) {
      const value = input.texts[type];
      if (typeof value === "string" && value.trim()) await setSetting(textKey(type), value.trim());
    }
  }
  return getAppsAdsSettings();
}
