export interface EngineStatusDto {
  state: string;
  modelId: string | null;
  port: number | null;
  ctx: number | null;
  variant: string | null;
  usedMtp: boolean;
  startupMs: number | null;
  warmupMs: number | null;
  error: string | null;
}

export interface DownloadProgressDto {
  modelId: string;
  state: string;
  received: number;
  total: number;
  error: string | null;
}

export interface CatalogModelDto {
  id: string;
  name: string;
  family: string;
  paramsB: number;
  tier: string;
  origin: string;
  sizeBytes: number;
  minRamGb: number;
  minVramGb: number;
  numCtx: number;
  supportsThinking: boolean;
  recommended: boolean;
  recommendedForHardware: boolean;
  translationQuality: "excellent" | "good" | "basic" | "limited";
  downloaded: boolean;
  filePresent: boolean;
  mtpAvailable: boolean;
  mtpDownloaded: boolean;
  mtpSize: number;
  legacyPresent: boolean;
  legacySizeBytes: number;
}

export interface CatalogInfoDto {
  enginePin: string;
  engineVariant: string | null;
  engineInstalled: boolean;
  modelsDir: string;
  models: CatalogModelDto[];
  recommendedId: string | null;
  autoStartId: string | null;
  cudaPackAvailable: boolean;
  cudaPackInstalled: boolean;
  cudaPackSize: number;
}

export interface HardwareInfoDto {
  gpu: {
    name: string;
    vramMb: number;
    vendor?: string;
    unifiedMemory?: boolean;
  } | null;
  totalRamGb: number;
}

export interface BenchmarkResultDto {
  modelId: string;
  modelName: string;
  backend: string | null;
  usedMtp: boolean;
  ctx: number | null;
  ttftMs: number;
  totalMs: number;
  promptTokens: number;
  completionTokens: number;
  tokensPerSec: number;
}

export interface RerankerStatusDto {
  downloaded: boolean;
  state: string;
  received: number;
  total: number;
  sizeOnDiskBytes: number;
  error: string | null;
}

export type SettingsTab =
  | "appearance"
  | "lessons"
  | "ai"
  | "databases"
  | "backup"
  | "advanced";

export function engineBackendLabel(variant: string | null | undefined): string {
  if (!variant) return "CPU";
  if (variant.includes("metal")) return "Metal";
  if (variant.includes("cuda")) return "CUDA";
  if (variant.includes("vulkan")) return "Vulkan";
  return "CPU";
}
