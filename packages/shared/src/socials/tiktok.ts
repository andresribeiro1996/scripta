import type { TikTokCreatorInfo, TikTokPostInput } from "./types.js";

export function canPostToTikTok(input: Partial<TikTokPostInput>, info: TikTokCreatorInfo): boolean {
  if (!input.privacyLevel || !info.privacyLevelOptions.includes(input.privacyLevel)) return false;
  const commercial = input.commercial;
  if (!commercial?.on) return true;
  if (!commercial.yourBrand && !commercial.brandedContent) return false;
  return !(commercial.brandedContent && input.privacyLevel === "SELF_ONLY");
}
