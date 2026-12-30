import { CheckCircle2, HardDriveDownload, Trash2 } from "lucide-react";
import { useTranslation } from "../../i18n/useTranslation";
import {
  DEFAULT_EMBEDDER_ID,
  EMBEDDER_MODELS,
  formatModelSize,
  isActiveDownloadState,
  type EmbedderModelStatusDto,
} from "../../utils/embedderModels";
import { Section } from "./SettingsPrimitives";

interface AiEmbeddersSectionProps {
  embedderStatuses: EmbedderModelStatusDto[];
  embedderActionError: string | null;
  aiRagEmbedderId: string | null;
  setAiRagEmbedderId: (id: string | null) => void;
  onStartEmbedderDownload: (modelId: string) => void;
  onCancelEmbedderDownload: () => void;
  onRemoveEmbedder: (modelId: string) => void;
}

export function AiEmbeddersSection({
  embedderStatuses,
  embedderActionError,
  aiRagEmbedderId,
  setAiRagEmbedderId,
  onStartEmbedderDownload,
  onCancelEmbedderDownload,
  onRemoveEmbedder,
}: AiEmbeddersSectionProps) {
  const { t } = useTranslation();

  return (
    <Section title={t("settings.ai.kbModels")}>
      <p className="mb-3 text-[13px]" style={{ color: "var(--tp-t-4)" }}>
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
              className="rounded-[var(--tp-radius-card)] border px-3 py-2"
              style={{
                borderColor: selected ? "var(--tp-accent)" : "var(--tp-b-2)",
                background: "var(--tp-bg-2)",
              }}
            >
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[13px] font-medium text-[var(--tp-t-1)]">
                      {t(`settings.ai.embedder.${meta.key}Name`)}
                    </span>
                    <span
                      className="inline-flex h-[24px] items-center rounded-[6px] px-[9px] text-[13px] font-medium leading-none"
                      style={{
                        background:
                          meta.tier === "quality"
                            ? "rgba(251,191,36,0.16)"
                            : meta.tier === "balanced"
                              ? "rgba(56,174,230,0.16)"
                              : "rgba(52,211,153,0.16)",
                        color:
                          meta.tier === "quality"
                            ? "#fbbf24"
                            : meta.tier === "balanced"
                              ? "#56beee"
                              : "#34d399",
                      }}
                    >
                      {t(`settings.ai.embedder.tier_${meta.tier}`)}
                    </span>
                    {status && (
                      <span className="text-[13px]" style={{ color: "var(--tp-t-4)" }}>
                        {t("settings.ai.embedder.meta", {
                          size: formatModelSize(status.total),
                          dim: status.dimension,
                        })}
                      </span>
                    )}
                  </div>
                  <div
                    className="mt-0.5 text-[13px] leading-relaxed"
                    style={{ color: "var(--tp-t-4)" }}
                  >
                    {t(`settings.ai.embedder.${meta.key}Desc`)}
                  </div>
                  {status?.error && status.state === "failed" && (
                    <div className="mt-1 text-[13px] text-red-400">{status.error}</div>
                  )}
                </div>
                <div className="shrink-0 flex items-center gap-1.5">
                  {downloaded ? (
                    <>
                      {selected ? (
                        <span className="text-[13px] font-medium text-emerald-400 inline-flex items-center gap-1">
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
                        onClick={() => onRemoveEmbedder(meta.id)}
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
                        className="text-[13px] min-w-[38px] text-right"
                        style={{ color: "var(--tp-t-4)" }}
                      >
                        {status.state === "verifying"
                          ? t("settings.aiV3.verifying")
                          : `${pct}%`}
                      </span>
                      <button className="tp-btn" onClick={onCancelEmbedderDownload}>
                        {t("settings.aiV3.cancel")}
                      </button>
                    </div>
                  ) : (
                    <button
                      className="tp-btn inline-flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed"
                      disabled={otherActive}
                      title={otherActive ? t("settings.ai.embedder.busy") : undefined}
                      onClick={() => onStartEmbedderDownload(meta.id)}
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
        <div className="mt-2 text-[13px] text-red-400">{embedderActionError}</div>
      )}
      {embedderStatuses.length > 0 &&
        aiRagEmbedderId !== null &&
        !embedderStatuses.find((item) => item.id === aiRagEmbedderId)?.downloaded && (
          <div className="mt-2 text-[13px] text-amber-400">
            {t("settings.ai.embedder.selectedMissing")}
          </div>
        )}
      {embedderStatuses.some(
        (item) => item.id === aiRagEmbedderId && item.downloaded,
      ) && (
        <div className="mt-2 text-[13px]" style={{ color: "var(--tp-t-3)" }}>
          {aiRagEmbedderId === DEFAULT_EMBEDDER_ID
            ? t("settings.ai.embedder.indexNote")
            : t("settings.ai.embedder.reindexNote")}
          {aiRagEmbedderId !== DEFAULT_EMBEDDER_ID && (
            <span className="block mt-1 text-amber-400">
              {t("settings.ai.embedder.loreReimportNote")}
            </span>
          )}
        </div>
      )}
    </Section>
  );
}
