import { CheckCircle2, HardDriveDownload, Loader2, Trash2 } from "lucide-react";
import { useTranslation } from "../../i18n/useTranslation";
import { sortCatalogModels } from "../../ai/modelCatalog";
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

  return (
    <Section title={t("settings.aiV3.title")}>
      <p className="mb-3 text-[13px]" style={{ color: "var(--tp-t-4)" }}>
        {t("settings.aiV3.subtitle")}
      </p>
      <div className="flex flex-col gap-2">
        {sortCatalogModels(catalog?.models ?? []).map((model) => {
          const dl = v3Downloads[model.id];
          const isActive = isActiveDownloadState(dl?.state);
          const pct = dl && dl.total > 0 ? Math.round((dl.received / dl.total) * 100) : 0;
          const isUnified = Boolean(hardware?.gpu?.unifiedMemory);
          const reqGb = isUnified ? model.minRamGb : model.minVramGb;
          const reqLabel = isUnified ? `${reqGb}+ GB RAM` : `${reqGb}+ GB VRAM`;
          const fits = hardware?.gpu
            ? isUnified
              ? hardware.totalRamGb >= model.minRamGb
              : hardware.gpu.vramMb >= model.minVramGb * 1024 && hardware.totalRamGb >= model.minRamGb
            : true;
          return (
            <div
              key={model.id}
              className="flex items-center gap-3 rounded-[var(--tp-radius-card)] border px-3.5 py-2.5"
              style={{ borderColor: "var(--tp-b-2)", background: "var(--tp-bg-2)" }}
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-[13px] font-medium text-[var(--tp-t-1)]">
                    {model.name}
                  </span>
                  {model.origin === "eu" && (
                    <span
                      className="shrink-0 inline-flex h-[22px] items-center rounded-[6px] px-[8px] text-[12px] font-medium leading-none"
                      style={{ background: "rgba(56,174,230,0.14)", color: "#7dd3fc" }}
                    >
                      EU
                    </span>
                  )}
                </div>
                <div className="mt-0.5 text-[12.5px] tabular-nums" style={{ color: "var(--tp-t-4)" }}>
                  {(model.sizeBytes / 1e9).toFixed(1)} GB · {Math.round(model.numCtx / 1024)}K ·{" "}
                  {translationLabel(model.translationQuality)}
                  {model.recommendedForHardware && ` · ${t("settings.aiV3.recommendedForPc")}`}
                  {model.legacyPresent &&
                    ` · ${t("settings.aiV3.legacySize", {
                      size: (model.legacySizeBytes / 1e9).toFixed(1),
                    })}`}
                </div>
              </div>
              {hardware?.gpu && (
                <span
                  className="shrink-0 inline-flex h-[24px] w-[98px] items-center justify-center rounded-[6px] px-[8px] text-[12px] font-medium leading-none tabular-nums whitespace-nowrap"
                  style={
                    fits
                      ? { background: "rgba(52,211,153,0.14)", color: "#34d399" }
                      : { background: "rgba(248,113,113,0.14)", color: "#f87171" }
                  }
                >
                  {reqLabel}
                </span>
              )}
              {model.downloaded ? (
                <div className="shrink-0 flex items-center gap-2">
                  {aiV3ChatModelId === model.id || engineStatus?.modelId === model.id ? (
                    <span
                      className="inline-flex items-center gap-1 text-[13px] font-medium"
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
                        className="inline-flex items-center gap-1 text-[13px]"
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
                  className="shrink-0 inline-flex items-center gap-1.5 text-[13px]"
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
                  <span className="text-[13px]" style={{ color: "var(--tp-t-4)" }}>
                    {pct}%
                  </span>
                  <button className="tp-btn" onClick={() => onCancelDownload(model.id)}>
                    {t("settings.aiV3.cancel")}
                  </button>
                </div>
              ) : (
                <button
                  className="tp-btn shrink-0 min-w-[126px] inline-flex items-center justify-center gap-1.5"
                  onClick={() => onStartDownload(model.id)}
                >
                  <HardDriveDownload className="w-3.5 h-3.5" />{" "}
                  {t("settings.aiV3.download")}
                </button>
              )}
              {model.legacyPresent && (
                <button
                  className="tp-btn shrink-0 inline-flex items-center justify-center"
                  aria-label={t("settings.aiV3.removeLegacy")}
                  onClick={() => onRemoveLegacyModel(model.id)}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
              {dl?.error && <span className="text-[13px] text-red-400">{dl.error}</span>}
            </div>
          );
        })}
      </div>
    </Section>
  );
}
