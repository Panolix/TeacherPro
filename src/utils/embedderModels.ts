export type EmbedderTier = "light" | "balanced" | "quality";

/** Must stay in sync with `EMBEDDERS` in src-tauri/src/ai/embeddings.rs. */
export const DEFAULT_EMBEDDER_ID = "granite-embedding-311m-multilingual-r2-q8";

export interface EmbedderModelMeta {
  id: string;
  /** i18n key suffix under settings.ai.embedder */
  key: string;
  tier: EmbedderTier;
}

/**
 * Knowledge-base embedding models in ascending order of runtime cost.
 * - light: IBM Granite 311M R2 int8 ONNX (768-dim, 512-token cap)
 * - balanced: BAAI BGE-M3 int8 ONNX (1024-dim, 8K context)
 * - quality: Qwen3-Embedding 0.6B Q8 GGUF (1024-dim, query instructions, 32K context)
 * Benchmarks (history textbook / exercise sheets) are recorded in CHANGELOG.md.
 */
export const EMBEDDER_MODELS: EmbedderModelMeta[] = [
  { id: DEFAULT_EMBEDDER_ID, key: "granite", tier: "light" },
  { id: "bge-m3-int8", key: "bgeM3", tier: "balanced" },
  { id: "qwen3-embedding-0.6b-q8", key: "qwen06b", tier: "quality" },
];

export function embedderMeta(id: string | null | undefined): EmbedderModelMeta | undefined {
  return EMBEDDER_MODELS.find((model) => model.id === id);
}

export interface EmbedderModelStatusDto {
  id: string;
  downloaded: boolean;
  state: string;
  received: number;
  total: number;
  sizeOnDiskBytes: number;
  dimension: number;
  error: string | null;
}

export const ACTIVE_DOWNLOAD_STATES = ["queued", "downloading", "verifying"] as const;

export function isActiveDownloadState(state: string | undefined): boolean {
  return (
    state !== undefined &&
    (ACTIVE_DOWNLOAD_STATES as readonly string[]).includes(state)
  );
}

export function formatModelSize(bytes: number): string {
  if (bytes >= 1_000_000_000) {
    return `${(bytes / 1_000_000_000).toFixed(1)} GB`;
  }
  return `${Math.round(bytes / 1_000_000)} MB`;
}
