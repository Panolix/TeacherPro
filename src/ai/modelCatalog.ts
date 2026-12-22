// AI v3 model catalog helpers. The Rust catalog (src-tauri/src/ai/catalog.rs)
// is the source of truth for model ids; this file only carries UI-side helpers.

/** v3 GGUF families without thinking support (per Rust catalog). */
const V3_NO_THINKING_PREFIXES = ["ministral", "smollm"];

export function doesV3ModelSupportThinking(modelId: string | null | undefined): boolean {
  if (!modelId) return true; // "Auto" resolves to the selected/downloaded model
  return !V3_NO_THINKING_PREFIXES.some((p) => modelId.startsWith(p));
}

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
  family: string;
  paramsB: number;
  sizeBytes: number;
  recommendedForHardware?: boolean;
}

/**
 * Orders model selectors deterministically: alphabetically by model family
 * (Gemma, GPT-OSS, Ministral, Qwen, ...), then by parameter count and download
 * size within each family. The hardware-recommended model keeps its badge but
 * is sorted like every other model instead of being pinned first. The input
 * array is never mutated.
 */
export function sortCatalogModels<T extends CatalogSortableModel>(
  models: readonly T[],
): T[] {
  return [...models].sort((a, b) => {
    const familyDelta = a.family
      .toLowerCase()
      .localeCompare(b.family.toLowerCase());
    if (familyDelta !== 0) return familyDelta;

    if (a.paramsB !== b.paramsB) return a.paramsB - b.paramsB;
    if (a.sizeBytes !== b.sizeBytes) return a.sizeBytes - b.sizeBytes;
    return a.name.localeCompare(b.name);
  });
}

export function formatModelTier(tier: string): string {
  return MODEL_TIER_LABELS[tier] ?? tier.charAt(0).toUpperCase() + tier.slice(1);
}
