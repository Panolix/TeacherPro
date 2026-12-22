// AI v3 model catalog helpers. The Rust catalog (src-tauri/src/ai/catalog.rs)
// is the source of truth for model ids; this file only carries UI-side helpers.

/** v3 GGUF families without thinking support (per Rust catalog). */
const V3_NO_THINKING_PREFIXES = ["ministral", "smollm"];

export function doesV3ModelSupportThinking(modelId: string | null | undefined): boolean {
  if (!modelId) return true; // "Auto" resolves to the selected/downloaded model
  return !V3_NO_THINKING_PREFIXES.some((p) => modelId.startsWith(p));
}

/** Display order matches the catalog's tier progression, smallest first. */
export const MODEL_TIER_ORDER: Record<string, number> = {
  lite: 0,
  balanced: 1,
  pro: 2,
  xl: 3,
  workstation: 4,
  eu: 5,
  smoke: 6,
};

const MODEL_TIER_LABELS: Record<string, string> = {
  lite: "Lite",
  balanced: "Balanced",
  pro: "Pro",
  xl: "XL",
  workstation: "Workstation",
  eu: "EU",
  smoke: "Smoke",
};

export interface CatalogSortableModel {
  name: string;
  tier: string;
  sizeBytes: number;
  recommendedForHardware: boolean;
}

/**
 * Orders model selectors deterministically: the hardware-recommended model
 * first, then tiers from Lite through Workstation/EU, and smallest first within
 * each tier. The input array is never mutated.
 */
export function sortCatalogModels<T extends CatalogSortableModel>(
  models: readonly T[],
): T[] {
  return [...models].sort((a, b) => {
    const recommendedDelta =
      Number(b.recommendedForHardware) - Number(a.recommendedForHardware);
    if (recommendedDelta !== 0) return recommendedDelta;

    const rankA = MODEL_TIER_ORDER[a.tier] ?? Number.MAX_SAFE_INTEGER;
    const rankB = MODEL_TIER_ORDER[b.tier] ?? Number.MAX_SAFE_INTEGER;
    if (rankA !== rankB) return rankA - rankB;
    if (a.sizeBytes !== b.sizeBytes) return a.sizeBytes - b.sizeBytes;
    return a.name.localeCompare(b.name);
  });
}

export function formatModelTier(tier: string): string {
  return MODEL_TIER_LABELS[tier] ?? tier.charAt(0).toUpperCase() + tier.slice(1);
}
