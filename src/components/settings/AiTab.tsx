import {
  CheckCircle2,
  Gauge,
  HardDriveDownload,
  Languages,
  Loader2,
  Trash2,
} from "lucide-react";
import { useTranslation } from "../../i18n/useTranslation";
import { formatModelTier, sortCatalogModels } from "../../ai/modelCatalog";
import {
  DEFAULT_EMBEDDER_ID,
  EMBEDDER_MODELS,
  formatModelSize,
  isActiveDownloadState,
} from "../../utils/embedderModels";
import { TRANSLATE_LANGUAGES } from "../../utils/translateLanguages";
import { FormRow, Section, ToggleRow } from "./SettingsPrimitives";
import { engineBackendLabel, type CatalogModelDto } from "./types";
import type { AiSettingsController } from "./useAiSettings";

interface AiTabProps {
  ai: AiSettingsController;
  aiEnabled: boolean;
  setAiEnabled: (value: boolean) => void;
  aiV3ChatModelId: string | null;
  setAiV3ChatModelId: (id: string | null) => void;
  aiV3RewriteModelId: string | null;
  setAiV3RewriteModelId: (id: string | null) => void;
  aiV3ContextSize: number | null;
  setAiV3ContextSize: (size: number | null) => void;
  aiPersistChats: boolean;
  setAiPersistChats: (value: boolean) => void;
  aiChatHistoryLimit: number;
  setAiChatHistoryLimit: (limit: number) => void;
  aiTemperature: number;
  setAiTemperature: (temp: number) => void;
  aiSystemPrompt: string;
  setAiSystemPrompt: (prompt: string) => void;
  aiThinkingEnabled: boolean;
  setAiThinkingEnabled: (value: boolean) => void;
  aiRagRerankEnabled: boolean;
  setAiRagRerankEnabled: (value: boolean) => void;
  aiRagEmbedderId: string | null;
  setAiRagEmbedderId: (id: string | null) => void;
  aiTranslateTargetLanguage: string;
  setAiTranslateTargetLanguage: (language: string) => void;
}

export function AiTab({
  ai,
  aiEnabled,
  setAiEnabled,
  aiV3ChatModelId,
  setAiV3ChatModelId,
  aiV3RewriteModelId,
  setAiV3RewriteModelId,
  aiV3ContextSize,
  setAiV3ContextSize,
  aiPersistChats,
  setAiPersistChats,
  aiChatHistoryLimit,
  setAiChatHistoryLimit,
  aiTemperature,
  setAiTemperature,
  aiSystemPrompt,
  setAiSystemPrompt,
  aiThinkingEnabled,
  setAiThinkingEnabled,
  aiRagRerankEnabled,
  setAiRagRerankEnabled,
  aiRagEmbedderId,
  setAiRagEmbedderId,
  aiTranslateTargetLanguage,
  setAiTranslateTargetLanguage,
}: AiTabProps) {
  const { t } = useTranslation();

  const {
    engineStatus,
    catalog,
    v3Downloads,
    hardware,
    packProgress,
    rerankerStatus,
    embedderStatuses,
    embedderActionError,
    deletingModelId,
    benchmarking,
    benchmarkResult,
    benchmarkError,
    contextMax,
    contextOptions,
    startDownload,
    cancelDownload,
    deleteModel,
    runBenchmark,
    removeLegacyModel,
    activateModel,
    startPackInstall,
    cancelPackInstall,
    removePack,
    startRerankerDownload,
    cancelRerankerDownload,
    removeReranker,
    startEmbedderDownload,
    cancelEmbedderDownload,
    removeEmbedder,
  } = ai;

  const translationLabel = (quality: CatalogModelDto["translationQuality"]) =>
    t(
      quality === "excellent"
        ? "settings.aiV3.translationExcellent"
        : quality === "good"
          ? "settings.aiV3.translationGood"
          : quality === "limited"
            ? "settings.aiV3.translationLimited"
            : "settings.aiV3.translationBasic",
    );

  const translationBadgeStyle = (quality: CatalogModelDto["translationQuality"]) => {
    switch (quality) {
      case "excellent":
        return { background: "rgba(34,197,94,0.16)", color: "#4ade80" };
      case "good":
        return { background: "rgba(59,130,246,0.16)", color: "#60a5fa" };
      case "limited":
        return { background: "rgba(239,68,68,0.16)", color: "#f87171" };
      default:
        return { background: "rgba(245,158,11,0.16)", color: "#fbbf24" };
    }
  };

  return (
    <>
      <Section title={t("settings.aiV3.title")}>
        <p className="mb-3 text-[12.5px]" style={{ color: "var(--tp-t-4)" }}>
          {t("settings.aiV3.subtitle")}
        </p>
        <div className="flex flex-col gap-2">
          {sortCatalogModels(catalog?.models ?? []).map((model) => {
            const dl = v3Downloads[model.id];
            const isActive = dl && ["queued", "downloading", "verifying"].includes(dl.state);
            const pct = dl && dl.total > 0 ? Math.round((dl.received / dl.total) * 100) : 0;
            return (
              <div
                key={model.id}
                className="flex items-center gap-3 rounded-lg border px-3 py-2"
                style={{ borderColor: "var(--tp-b-2)", background: "var(--tp-bg-2)" }}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-[13px] font-medium text-[var(--tp-t-1)]">
                      {model.name}
                    </span>
                    {model.recommendedForHardware && (
                      <span
                        className="shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-medium"
                        style={{ background: "var(--tp-accent)", color: "#fff" }}
                      >
                        {t("settings.aiV3.recommendedForPc")}
                      </span>
                    )}
                    <span
                      className="shrink-0 inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px]"
                      style={translationBadgeStyle(model.translationQuality)}
                    >
                      <Languages className="w-3 h-3" />
                      {translationLabel(model.translationQuality)}
                    </span>
                    {model.origin === "eu" && (
                      <span
                        className="shrink-0 rounded-full px-1.5 py-0.5 text-[11px]"
                        style={{ background: "var(--tp-accent)", color: "#fff" }}
                      >
                        EU
                      </span>
                    )}
                  </div>
                  <div className="text-[11px]" style={{ color: "var(--tp-t-4)" }}>
                    {formatModelTier(model.tier)} · {(model.sizeBytes / 1e9).toFixed(1)} GB · VRAM{" "}
                    {model.minVramGb}+ GB · RAM {model.minRamGb}+ GB ·{" "}
                    {Math.round(model.numCtx / 1024)}K ctx
                    {model.mtpAvailable && " · MTP"}
                    {hardware?.gpu && !hardware.gpu.unifiedMemory && (
                      <>
                        {" "}·{" "}
                        {hardware.gpu.vramMb >= model.minVramGb * 1024 &&
                        hardware.totalRamGb >= model.minRamGb ? (
                          <span style={{ color: "#4ade80" }}>
                            {t("settings.aiV3.fitsVram")}
                          </span>
                        ) : (
                          <span style={{ color: "#f87171" }}>
                            {t("settings.aiV3.mayNotFit")}
                          </span>
                        )}
                      </>
                    )}
                    {model.legacyPresent &&
                      ` · ${t("settings.aiV3.legacySize", {
                        size: (model.legacySizeBytes / 1e9).toFixed(1),
                      })}`}
                  </div>
                </div>
                {model.downloaded ? (
                  <div className="shrink-0 flex items-center gap-2">
                    {aiV3ChatModelId === model.id || engineStatus?.modelId === model.id ? (
                      <span
                        className="inline-flex items-center gap-1 text-[11px] font-medium"
                        style={{ color: "var(--tp-accent)" }}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" /> {t("settings.aiV3.active")}
                      </span>
                    ) : (
                      <button
                        className="tp-btn inline-flex items-center gap-1.5"
                        onClick={() => void activateModel(model.id)}
                      >
                        {t("settings.aiV3.use")}
                      </button>
                    )}
                    {model.mtpAvailable &&
                      !model.mtpDownloaded &&
                      (isActive ? (
                        <span
                          className="inline-flex items-center gap-1 text-[11px]"
                          style={{ color: "var(--tp-t-4)" }}
                        >
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          {pct}%
                        </span>
                      ) : (
                        <button
                          className="tp-btn inline-flex items-center gap-1.5"
                          onClick={() => void startDownload(model.id)}
                        >
                          <HardDriveDownload className="w-3.5 h-3.5" />
                          {t("settings.aiV3.downloadMtp")}
                        </button>
                      ))}
                    <button
                      className="tp-btn inline-flex items-center justify-center"
                      title={t("settings.aiV3.delete")}
                      aria-label={t("settings.aiV3.delete")}
                      disabled={deletingModelId === model.id}
                      onClick={() => void deleteModel(model.id)}
                    >
                      {deletingModelId === model.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                ) : dl?.state === "verifying" ? (
                  <span
                    className="shrink-0 inline-flex items-center gap-1.5 text-[11px]"
                    style={{ color: "var(--tp-t-4)" }}
                  >
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />{" "}
                    {t("settings.aiV3.verifying")}
                  </span>
                ) : isActive ? (
                  <div className="shrink-0 flex items-center gap-2">
                    <div
                      className="w-24 h-1.5 rounded-full overflow-hidden"
                      style={{ background: "var(--tp-bg-1)" }}
                    >
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${pct}%`, background: "var(--tp-accent)" }}
                      />
                    </div>
                    <span className="text-[11px]" style={{ color: "var(--tp-t-4)" }}>
                      {pct}%
                    </span>
                    <button className="tp-btn" onClick={() => void cancelDownload(model.id)}>
                      {t("settings.aiV3.cancel")}
                    </button>
                  </div>
                ) : (
                  <button
                    className="tp-btn shrink-0 inline-flex items-center gap-1.5"
                    onClick={() => void startDownload(model.id)}
                  >
                    <HardDriveDownload className="w-3.5 h-3.5" />{" "}
                    {t("settings.aiV3.download")}
                  </button>
                )}
                {model.legacyPresent && (
                  <button
                    className="tp-btn shrink-0 inline-flex items-center justify-center"
                    title={t("settings.aiV3.removeLegacyHint")}
                    aria-label={t("settings.aiV3.removeLegacy")}
                    onClick={() => void removeLegacyModel(model.id)}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
                {dl?.error && <span className="text-[11px] text-red-400">{dl.error}</span>}
              </div>
            );
          })}
        </div>
      </Section>

      <Section title={t("settings.aiV3.systemTitle")}>
        <div
          className="rounded-lg border px-3 py-2 text-[12.5px]"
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
            onClick={() => void runBenchmark()}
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
              className="mt-2 flex items-center gap-3 rounded-lg border px-3 py-2"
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
                <button className="tp-btn shrink-0" onClick={() => void removePack()}>
                  {t("settings.aiV3.removePack")}
                </button>
              ) : packProgress &&
                ["queued", "downloading", "verifying"].includes(packProgress.state) ? (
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
                  <button className="tp-btn" onClick={() => void cancelPackInstall()}>
                    {t("settings.aiV3.cancel")}
                  </button>
                </div>
              ) : (
                <button
                  className="tp-btn shrink-0 inline-flex items-center gap-1.5"
                  onClick={() => void startPackInstall()}
                >
                  <HardDriveDownload className="w-3.5 h-3.5" />{" "}
                  {t("settings.aiV3.installPack")}
                </button>
              )}
            </div>
          )}
      </Section>

      <Section title={t("settings.ai.aiRuntime")}>
        <ToggleRow
          label={t("settings.ai.enableLocalAi")}
          desc={t("settings.ai.enableLocalAiDesc")}
          value={aiEnabled}
          onChange={setAiEnabled}
        />
        <ToggleRow
          label={t("settings.ai.persistChats")}
          desc={t("settings.ai.persistChatsDesc")}
          value={aiPersistChats}
          onChange={setAiPersistChats}
        />
        <ToggleRow
          label={t("settings.ai.thinkingMode")}
          desc={t("settings.ai.thinkingModeDesc")}
          value={aiThinkingEnabled}
          onChange={setAiThinkingEnabled}
        />
        <ToggleRow
          label={t("settings.ai.ragReranker")}
          desc={t("settings.ai.ragRerankerDesc")}
          value={aiRagRerankEnabled}
          onChange={setAiRagRerankEnabled}
        />
        {(aiRagRerankEnabled ||
          rerankerStatus?.downloaded ||
          (rerankerStatus &&
            ["queued", "downloading", "verifying"].includes(rerankerStatus.state))) && (
          <div
            className="mt-2 flex items-center gap-3 rounded-lg border px-3 py-2"
            style={{ borderColor: "var(--tp-b-2)", background: "var(--tp-bg-2)" }}
          >
            <div className="min-w-0 flex-1">
              <div className="text-[12.5px] font-medium text-[var(--tp-t-1)]">
                BAAI / BGE Reranker v2 M3
              </div>
              <div className="text-[11px]" style={{ color: "var(--tp-t-4)" }}>
                {rerankerStatus?.downloaded
                  ? t("settings.ai.ragRerankerInstalled")
                  : t("settings.ai.ragRerankerNotDownloaded")}
              </div>
              {rerankerStatus?.error && rerankerStatus.state === "failed" && (
                <div className="text-[11px] text-red-400">{rerankerStatus.error}</div>
              )}
            </div>
            {rerankerStatus?.downloaded ? (
              <button
                className="tp-btn shrink-0 inline-flex items-center gap-1.5"
                title={t("settings.ai.ragRerankerRemove")}
                aria-label={t("settings.ai.ragRerankerRemove")}
                onClick={() => void removeReranker()}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            ) : rerankerStatus &&
              ["queued", "downloading", "verifying"].includes(rerankerStatus.state) ? (
              <div className="shrink-0 flex items-center gap-2">
                <div
                  className="w-24 h-1.5 rounded-full overflow-hidden"
                  style={{ background: "var(--tp-bg-1)" }}
                >
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${rerankerStatus.total > 0 ? Math.min(100, Math.round((rerankerStatus.received / rerankerStatus.total) * 100)) : 0}%`,
                      background: "var(--tp-accent)",
                    }}
                  />
                </div>
                <span className="text-[11px]" style={{ color: "var(--tp-t-4)" }}>
                  {rerankerStatus.state === "verifying"
                    ? t("settings.aiV3.verifying")
                    : `${rerankerStatus.total > 0 ? Math.min(100, Math.round((rerankerStatus.received / rerankerStatus.total) * 100)) : 0}%`}
                </span>
                <button className="tp-btn" onClick={() => void cancelRerankerDownload()}>
                  {t("settings.aiV3.cancel")}
                </button>
              </div>
            ) : (
              <button
                className="tp-btn shrink-0 inline-flex items-center gap-1.5"
                onClick={() => void startRerankerDownload()}
              >
                <HardDriveDownload className="w-3.5 h-3.5" />
                {t("settings.ai.ragRerankerDownload")}
              </button>
            )}
          </div>
        )}
      </Section>

      <Section title={t("settings.ai.kbModels")}>
        <p className="mb-3 text-[12.5px]" style={{ color: "var(--tp-t-4)" }}>
          {t("settings.ai.kbModelsDesc")}
        </p>
        <div className="space-y-2">
          {EMBEDDER_MODELS.map((meta) => {
            const status = embedderStatuses.find((item) => item.id === meta.id);
            const downloaded = status?.downloaded ?? false;
            const active = isActiveDownloadState(status?.state);
            const selected = aiRagEmbedderId === meta.id;
            const pct =
              status && status.total > 0
                ? Math.min(100, Math.round((status.received / status.total) * 100))
                : 0;
            const otherActive = embedderStatuses.some(
              (item) => item.id !== meta.id && isActiveDownloadState(item.state),
            );
            return (
              <div
                key={meta.id}
                className="rounded-lg border px-3 py-2"
                style={{
                  borderColor: selected ? "var(--tp-accent)" : "var(--tp-b-2)",
                  background: "var(--tp-bg-2)",
                }}
              >
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[12.5px] font-medium text-[var(--tp-t-1)]">
                        {t(`settings.ai.embedder.${meta.key}Name`)}
                      </span>
                      <span
                        className="text-[11px] px-1.5 py-0.5 rounded-full"
                        style={{
                          background:
                            meta.tier === "quality"
                              ? "rgba(245,158,11,0.16)"
                              : meta.tier === "balanced"
                                ? "rgba(59,130,246,0.16)"
                                : "rgba(16,185,129,0.16)",
                          color:
                            meta.tier === "quality"
                              ? "#fbbf24"
                              : meta.tier === "balanced"
                                ? "#60a5fa"
                                : "#34d399",
                        }}
                      >
                        {t(`settings.ai.embedder.tier_${meta.tier}`)}
                      </span>
                      {status && (
                        <span className="text-[11px]" style={{ color: "var(--tp-t-4)" }}>
                          {t("settings.ai.embedder.meta", {
                            size: formatModelSize(status.total),
                            dim: status.dimension,
                          })}
                        </span>
                      )}
                    </div>
                    <div
                      className="mt-0.5 text-[11px] leading-relaxed"
                      style={{ color: "var(--tp-t-4)" }}
                    >
                      {t(`settings.ai.embedder.${meta.key}Desc`)}
                    </div>
                    {status?.error && status.state === "failed" && (
                      <div className="mt-1 text-[11px] text-red-400">{status.error}</div>
                    )}
                  </div>
                  <div className="shrink-0 flex items-center gap-1.5">
                    {downloaded ? (
                      <>
                        {selected ? (
                          <span className="text-[11px] font-medium text-emerald-400 inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3.5 h-3.5" />{" "}
                            {t("settings.ai.embedder.selected")}
                          </span>
                        ) : (
                          <button
                            className="tp-btn"
                            onClick={() => setAiRagEmbedderId(meta.id)}
                          >
                            {t("settings.ai.embedder.use")}
                          </button>
                        )}
                        <button
                          className="tp-btn inline-flex items-center"
                          title={t("settings.ai.embedder.remove")}
                          aria-label={t("settings.ai.embedder.remove")}
                          disabled={active}
                          onClick={() => void removeEmbedder(meta.id)}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    ) : active && status ? (
                      <div className="flex items-center gap-2">
                        <div
                          className="w-24 h-1.5 rounded-full overflow-hidden"
                          style={{ background: "var(--tp-bg-1)" }}
                        >
                          <div
                            className="h-full rounded-full"
                            style={{ width: `${pct}%`, background: "var(--tp-accent)" }}
                          />
                        </div>
                        <span
                          className="text-[11px] min-w-[38px] text-right"
                          style={{ color: "var(--tp-t-4)" }}
                        >
                          {status.state === "verifying"
                            ? t("settings.aiV3.verifying")
                            : `${pct}%`}
                        </span>
                        <button
                          className="tp-btn"
                          onClick={() => void cancelEmbedderDownload()}
                        >
                          {t("settings.aiV3.cancel")}
                        </button>
                      </div>
                    ) : (
                      <button
                        className="tp-btn inline-flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed"
                        disabled={otherActive}
                        title={otherActive ? t("settings.ai.embedder.busy") : undefined}
                        onClick={() => void startEmbedderDownload(meta.id)}
                      >
                        <HardDriveDownload className="w-3.5 h-3.5" />
                        {status?.state === "failed"
                          ? t("settings.ai.embedder.retry")
                          : t("settings.ai.embedder.download")}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        {embedderActionError && (
          <div className="mt-2 text-[11px] text-red-400">{embedderActionError}</div>
        )}
        {embedderStatuses.length > 0 &&
          aiRagEmbedderId !== null &&
          !embedderStatuses.find((item) => item.id === aiRagEmbedderId)?.downloaded && (
            <div className="mt-2 text-[11px] text-amber-400">
              {t("settings.ai.embedder.selectedMissing")}
            </div>
          )}
        {embedderStatuses.some(
          (item) => item.id === aiRagEmbedderId && item.downloaded,
        ) && (
          <div className="mt-2 text-[11px]" style={{ color: "var(--tp-t-3)" }}>
            {aiRagEmbedderId === DEFAULT_EMBEDDER_ID
              ? t("settings.ai.embedder.indexNote")
              : t("settings.ai.embedder.reindexNote")}
          </div>
        )}
      </Section>

      <Section title={t("settings.ai.modelRouting")}>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <FormRow label={t("settings.ai.chatModel")}>
            <select
              className="tp-input"
              value={aiV3ChatModelId ?? ""}
              onChange={(e) => setAiV3ChatModelId(e.target.value || null)}
            >
              <option value="">{t("settings.aiV3.autoModel")}</option>
              {sortCatalogModels(catalog?.models ?? [])
                .filter((m) => m.downloaded && m.tier !== "smoke")
                .map((m) => (
                  <option key={`chat-${m.id}`} value={m.id}>
                    {m.name}
                  </option>
                ))}
            </select>
          </FormRow>
          <FormRow label={t("settings.ai.rewriteTranslateModel")}>
            <select
              className="tp-input"
              value={aiV3RewriteModelId ?? ""}
              onChange={(e) => setAiV3RewriteModelId(e.target.value || null)}
            >
              <option value="">{t("settings.aiV3.autoModel")}</option>
              {sortCatalogModels(catalog?.models ?? [])
                .filter((m) => m.downloaded && m.tier !== "smoke")
                .map((m) => (
                  <option key={`rw-${m.id}`} value={m.id}>
                    {m.name}
                  </option>
                ))}
            </select>
          </FormRow>
        </div>
        <FormRow
          label={t("settings.aiV3.contextSize")}
          hint={t("settings.aiV3.contextHint", {
            max: Math.round(contextMax / 1024),
          })}
        >
          <select
            className="tp-input"
            value={aiV3ContextSize ?? ""}
            onChange={(e) =>
              setAiV3ContextSize(e.target.value ? Number(e.target.value) : null)
            }
          >
            <option value="">{t("settings.aiV3.contextAuto")}</option>
            {contextOptions.map((size) => (
              <option key={size} value={size}>
                {size / 1024}K
              </option>
            ))}
          </select>
        </FormRow>
        <p className="text-[11px] mt-2" style={{ color: "var(--tp-t-4)" }}>
          {t("settings.aiV3.routingHint")}
        </p>
      </Section>

      <Section title={t("settings.ai.generationParameters")}>
        <FormRow label={t("settings.ai.memoryTurns")}>
          <select
            className="tp-input"
            value={aiChatHistoryLimit}
            onChange={(e) => setAiChatHistoryLimit(Number(e.target.value))}
          >
            <option value={4}>{t("settings.ai.memoryTurnsOptions.4")}</option>
            <option value={10}>{t("settings.ai.memoryTurnsOptions.10")}</option>
            <option value={20}>{t("settings.ai.memoryTurnsOptions.20")}</option>
            <option value={40}>{t("settings.ai.memoryTurnsOptions.40")}</option>
            <option value={9999}>{t("settings.ai.memoryTurnsOptions.all")}</option>
          </select>
        </FormRow>
        <FormRow label={t("settings.ai.creativity")}>
          <select
            className="tp-input"
            value={aiTemperature}
            onChange={(e) => setAiTemperature(Number(e.target.value))}
          >
            <option value={0.1}>{t("settings.ai.creativityOptions.0_1")}</option>
            <option value={0.4}>{t("settings.ai.creativityOptions.0_4")}</option>
            <option value={0.7}>{t("settings.ai.creativityOptions.0_7")}</option>
            <option value={1.0}>{t("settings.ai.creativityOptions.1_0")}</option>
            <option value={1.4}>{t("settings.ai.creativityOptions.1_4")}</option>
          </select>
        </FormRow>
        <FormRow label={t("settings.ai.translationTargetLanguage")}>
          <select
            className="tp-input"
            value={aiTranslateTargetLanguage}
            onChange={(e) => setAiTranslateTargetLanguage(e.target.value)}
          >
            {TRANSLATE_LANGUAGES.map((lang) => (
              <option key={lang.code} value={lang.name}>
                {t(`languages.${lang.code}`)}
              </option>
            ))}
          </select>
        </FormRow>
        <FormRow
          label={t("settings.ai.customAiPersonality")}
          hint={t("settings.ai.customAiPersonalityHint")}
        >
          <textarea
            className="tp-input"
            placeholder={t("settings.ai.customAiPersonalityPlaceholder")}
            value={aiSystemPrompt}
            onChange={(e) => setAiSystemPrompt(e.target.value)}
            style={{
              height: "auto",
              minHeight: 90,
              padding: "10px 12px",
              resize: "vertical",
            }}
          />
        </FormRow>
      </Section>
    </>
  );
}
