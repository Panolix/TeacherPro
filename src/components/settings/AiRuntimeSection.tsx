import { HardDriveDownload, Trash2 } from "lucide-react";
import { useTranslation } from "../../i18n/useTranslation";
import { isActiveDownloadState } from "../../utils/embedderModels";
import { Section, ToggleRow } from "./SettingsPrimitives";
import type { RerankerStatusDto } from "./types";

interface AiRuntimeSectionProps {
  aiEnabled: boolean;
  setAiEnabled: (value: boolean) => void;
  aiPersistChats: boolean;
  setAiPersistChats: (value: boolean) => void;
  aiThinkingEnabled: boolean;
  setAiThinkingEnabled: (value: boolean) => void;
  aiRagRerankEnabled: boolean;
  setAiRagRerankEnabled: (value: boolean) => void;
  rerankerStatus: RerankerStatusDto | null;
  onStartRerankerDownload: () => void;
  onCancelRerankerDownload: () => void;
  onRemoveReranker: () => void;
}

export function AiRuntimeSection({
  aiEnabled,
  setAiEnabled,
  aiPersistChats,
  setAiPersistChats,
  aiThinkingEnabled,
  setAiThinkingEnabled,
  aiRagRerankEnabled,
  setAiRagRerankEnabled,
  rerankerStatus,
  onStartRerankerDownload,
  onCancelRerankerDownload,
  onRemoveReranker,
}: AiRuntimeSectionProps) {
  const { t } = useTranslation();

  return (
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
        isActiveDownloadState(rerankerStatus?.state)) && (
        <div
          className="mt-2 flex items-center gap-3 rounded-[var(--tp-radius-card)] border px-3 py-2"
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
              onClick={onRemoveReranker}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          ) : rerankerStatus && isActiveDownloadState(rerankerStatus.state) ? (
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
              <button className="tp-btn" onClick={onCancelRerankerDownload}>
                {t("settings.aiV3.cancel")}
              </button>
            </div>
          ) : (
            <button
              className="tp-btn shrink-0 inline-flex items-center gap-1.5"
              onClick={onStartRerankerDownload}
            >
              <HardDriveDownload className="w-3.5 h-3.5" />
              {t("settings.ai.ragRerankerDownload")}
            </button>
          )}
        </div>
      )}
    </Section>
  );
}
