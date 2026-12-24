import { Gauge, HardDriveDownload, Loader2 } from "lucide-react";
import { useTranslation } from "../../i18n/useTranslation";
import { isActiveDownloadState } from "../../utils/embedderModels";
import { Section } from "./SettingsPrimitives";
import {
  engineBackendLabel,
  type BenchmarkResultDto,
  type CatalogInfoDto,
  type DownloadProgressDto,
  type EngineStatusDto,
  type HardwareInfoDto,
} from "./types";

interface AiSystemSectionProps {
  hardware: HardwareInfoDto | null;
  engineStatus: EngineStatusDto | null;
  catalog: CatalogInfoDto | null;
  packProgress: DownloadProgressDto | null;
  benchmarking: boolean;
  benchmarkResult: BenchmarkResultDto | null;
  benchmarkError: string | null;
  onRunBenchmark: () => void;
  onStartPackInstall: () => void;
  onCancelPackInstall: () => void;
  onRemovePack: () => void;
}

export function AiSystemSection({
  hardware,
  engineStatus,
  catalog,
  packProgress,
  benchmarking,
  benchmarkResult,
  benchmarkError,
  onRunBenchmark,
  onStartPackInstall,
  onCancelPackInstall,
  onRemovePack,
}: AiSystemSectionProps) {
  const { t } = useTranslation();

  return (
    <Section title={t("settings.aiV3.systemTitle")}>
      <div
        className="rounded-[var(--tp-radius-card)] border px-3 py-2 text-[12.5px]"
        style={{ borderColor: "var(--tp-b-2)", background: "var(--tp-bg-2)" }}
      >
        <div className="text-[var(--tp-t-1)]">
          {hardware?.gpu
            ? hardware.gpu.unifiedMemory
              ? t(
                  hardware.gpu.vendor === "apple"
                    ? "settings.aiV3.gpuDetectedUnified"
                    : "settings.aiV3.gpuDetectedShared",
                  {
                    name: hardware.gpu.name,
                    vram: Math.round(hardware.gpu.vramMb / 1024),
                  },
                )
              : t("settings.aiV3.gpuDetected", {
                  name: hardware.gpu.name,
                  vram: Math.round(hardware.gpu.vramMb / 1024),
                })
            : t("settings.aiV3.gpuNone")}
        </div>
        <div className="text-[11px]" style={{ color: "var(--tp-t-4)" }}>
          {t("settings.aiV3.ramDetected", { ram: hardware?.totalRamGb ?? "?" })}
        </div>
        <div className="text-[11px]" style={{ color: "var(--tp-t-4)" }}>
          {t("settings.aiV3.engineBackend", {
            backend: engineBackendLabel(engineStatus?.variant ?? catalog?.engineVariant),
          })}
        </div>
        {engineStatus?.startupMs != null && (
          <div className="text-[11px]" style={{ color: "var(--tp-t-4)" }}>
            {t("settings.aiV3.startupTime", {
              seconds: (engineStatus.startupMs / 1000).toFixed(1),
            })}
          </div>
        )}
        {engineStatus?.warmupMs != null && (
          <div className="text-[11px]" style={{ color: "var(--tp-t-4)" }}>
            {t("settings.aiV3.warmupTime", {
              seconds: (engineStatus.warmupMs / 1000).toFixed(1),
            })}
          </div>
        )}
        {catalog?.autoStartId && (
          <div className="text-[11px]" style={{ color: "var(--tp-t-4)" }}>
            {t("settings.aiV3.autoStart", {
              name:
                catalog.models.find((m) => m.id === catalog.autoStartId)?.name ??
                catalog.autoStartId,
            })}
          </div>
        )}
        {engineStatus?.usedMtp && (
          <div className="text-[11px]" style={{ color: "#4ade80" }}>
            {t("settings.aiV3.mtpActive")}
          </div>
        )}
        {hardware?.gpu?.vendor === "apple" && (
          <div className="text-[11px]" style={{ color: "var(--tp-t-4)" }}>
            {t("settings.aiV3.appleMetalNote")}
          </div>
        )}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          className="tp-btn inline-flex items-center gap-1.5"
          onClick={onRunBenchmark}
          disabled={benchmarking}
          title={t("settings.aiV3.benchmarkHint")}
        >
          {benchmarking ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Gauge className="w-3.5 h-3.5" />
          )}
          {t("settings.aiV3.runBenchmark")}
        </button>
        {benchmarkResult && (
          <span className="text-[11px]" style={{ color: "var(--tp-t-4)" }}>
            {t("settings.aiV3.benchmarkResult", {
              backend: benchmarkResult.backend ?? "?",
              ttft: benchmarkResult.ttftMs,
              tps: benchmarkResult.tokensPerSec.toFixed(1),
              tokens: benchmarkResult.completionTokens,
              ctx: benchmarkResult.ctx ?? "?",
              mtp: benchmarkResult.usedMtp ? " · MTP" : "",
            })}
          </span>
        )}
        {benchmarkError && <span className="text-[11px] text-red-400">{benchmarkError}</span>}
      </div>

      {catalog?.cudaPackAvailable &&
        (hardware?.gpu?.vendor === "nvidia" || catalog.cudaPackInstalled) && (
          <div
            className="mt-2 flex items-center gap-3 rounded-[var(--tp-radius-card)] border px-3 py-2"
            style={{ borderColor: "var(--tp-b-2)", background: "var(--tp-bg-2)" }}
          >
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-medium text-[var(--tp-t-1)]">
                {t("settings.aiV3.cudaPack")}
              </div>
              <div className="text-[11px]" style={{ color: "var(--tp-t-4)" }}>
                {catalog.cudaPackInstalled
                  ? t("settings.aiV3.cudaPackInstalled")
                  : t("settings.aiV3.cudaPackDesc", {
                      size: (catalog.cudaPackSize / 1e9).toFixed(1),
                    })}
              </div>
              {packProgress?.error && (
                <div className="text-[11px] text-red-400">{packProgress.error}</div>
              )}
            </div>
            {catalog.cudaPackInstalled ? (
              <button className="tp-btn shrink-0" onClick={onRemovePack}>
                {t("settings.aiV3.removePack")}
              </button>
            ) : packProgress && isActiveDownloadState(packProgress.state) ? (
              <div className="shrink-0 flex items-center gap-2">
                <div
                  className="w-24 h-1.5 rounded-full overflow-hidden"
                  style={{ background: "var(--tp-bg-1)" }}
                >
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${packProgress.total > 0 ? Math.round((packProgress.received / packProgress.total) * 100) : 0}%`,
                      background: "var(--tp-accent)",
                    }}
                  />
                </div>
                <span className="text-[11px]" style={{ color: "var(--tp-t-4)" }}>
                  {packProgress.state === "verifying"
                    ? t("settings.aiV3.verifying")
                    : `${packProgress.total > 0 ? Math.round((packProgress.received / packProgress.total) * 100) : 0}%`}
                </span>
                <button className="tp-btn" onClick={onCancelPackInstall}>
                  {t("settings.aiV3.cancel")}
                </button>
              </div>
            ) : (
              <button
                className="tp-btn shrink-0 inline-flex items-center gap-1.5"
                onClick={onStartPackInstall}
              >
                <HardDriveDownload className="w-3.5 h-3.5" />{" "}
                {t("settings.aiV3.installPack")}
              </button>
            )}
          </div>
        )}
    </Section>
  );
}
