import { DEFAULT_TIER_PRESET, type TierlistData } from "@scripta/shared";

export function tierlistCreateDirty(draft: { name: string; pool: string[]; tiers: TierlistData["tiers"]; visibility: string; access: string; direction: string }): boolean {
  return draft.name.trim() !== ""
    || draft.pool.length > 0
    || draft.visibility !== "private"
    || draft.access !== "anonymous"
    || draft.direction !== "best"
    || draft.tiers.length !== DEFAULT_TIER_PRESET.length
    || draft.tiers.some((tier, index) => tier.label !== DEFAULT_TIER_PRESET[index].label || tier.color !== DEFAULT_TIER_PRESET[index].color);
}
