import { CheckCircle2, HardDriveDownload, Languages, Loader2, Trash2 } from "lucide-react";
import { useTranslation } from "../../i18n/useTranslation";
import { formatModelTier, sortCatalogModels } from "../../ai/modelCatalog";
import { isActiveDownloadState } from "../../utils/embedderModels";
import { Section } from "./SettingsPrimitives";
import type {
  CatalogInfoDto,
  CatalogModelDto,
  DownloadProgressDto,
  EngineStatusDto,
  HardwareInfoDto,
} from "./types";

interface AiModelsSectionProps {
  catalog: CatalogInfoDto | null;
  engineStatus: EngineStatusDto | null;
  hardware: HardwareInfoDto | null;
  v3Downloads: Record<string, DownloadProgressDto>;
  aiV3ChatModelId: string | null;
  deletingModelId: string | null;
  onStartDownload: (modelId: string) => void;
  onCancelDownload: (modelId: string) => void;
  onDeleteModel: (modelId: string) => void;
  onActivateModel: (modelId: string) => void;
  onRemoveLegacyModel: (modelId: string) => void;
}

export function AiModelsSection({
  catalog,
  engineStatus,
  hardware,
  v3Downloads,
  aiV3ChatModelId,
  deletingModelId,
  onStartDownload,
  onCancelDownload,
  onDeleteModel,
  onActivateModel,
  onRemoveLegacyModel,
}: AiModelsSectionProps) {
  const { t } = useTranslation();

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
    <Section title={t("settings.aiV3.title")}>
      <p className="mb-3 text-[12.5px]" style={{ color: "var(--tp-t-4)" }}>
        {t("settings.aiV3.subtitle")}
      </p>
      <div className="flex flex-col gap-2">
        {sortCatalogModels(catalog?.models ?? []).map((model) => {
          const dl = v3Downloads[model.id];
          const isActive = isActiveDownloadState(dl?.state);
          const pct = dl && dl.total > 0 ? Math.round((dl.received / dl.total) * 100) : 0;
          return (
            <div
              key={model.id}
              className="flex items-center gap-3 rounded-[var(--tp-radius-card)] border px-3 py-2"
              style={{ borderColor: "var(--tp-b-2)", background: "var(--tp-bg-2)" }}
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate text-[13px] font-medium text-[var(--tp-t-1)]">
                    {model.name}
                  </span>
                  {model.recommendedForHardware && (
                    <span
                      className="shrink-0 inline-flex h-[22px] items-center rounded-[5px] px-[7px] text-[11.5px] font-medium"
                      style={{ background: "var(--tp-accent)", color: "#06131c" }}
                    >
                      {t("settings.aiV3.recommendedForPc")}
                    </span>
                  )}
                  <span
                    className="shrink-0 inline-flex h-[22px] items-center gap-1 rounded-[5px] px-[7px] text-[11.5px] font-medium"
                    style={translationBadgeStyle(model.translationQuality)}
                  >
                    <Languages className="w-3 h-3" />
                    {translationLabel(model.translationQuality)}
                  </span>
                  {model.origin === "eu" && (
                    <span
                      className="shrink-0 inline-flex h-[22px] items-center rounded-[5px] px-[7px] text-[11.5px] font-medium"
                      style={{ background: "var(--tp-accent)", color: "#06131c" }}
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
                      onClick={() => onActivateModel(model.id)}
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
                        onClick={() => onStartDownload(model.id)}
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
                    onClick={() => onDeleteModel(model.id)}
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
                  <button className="tp-btn" onClick={() => onCancelDownload(model.id)}>
                    {t("settings.aiV3.cancel")}
                  </button>
                </div>
              ) : (
                <button
                  className="tp-btn shrink-0 inline-flex items-center gap-1.5"
                  onClick={() => onStartDownload(model.id)}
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
                  onClick={() => onRemoveLegacyModel(model.id)}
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
  );
}
