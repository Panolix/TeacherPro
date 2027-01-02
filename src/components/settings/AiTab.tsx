import { AiEmbeddersSection } from "./AiEmbeddersSection";
import { AiModelsSection } from "./AiModelsSection";
import { AiRuntimeSection } from "./AiRuntimeSection";
import { AiSystemSection } from "./AiSystemSection";
import { FormRow, Section } from "./SettingsPrimitives";
import { sortCatalogModels } from "../../ai/modelCatalog";
import { useTranslation } from "../../i18n/useTranslation";
import { TRANSLATE_LANGUAGES } from "../../utils/translateLanguages";
import type { AiSettingsController } from "./useAiSettings";
import { ArrowRight, BookOpen } from "lucide-react";
import Select from "../Select";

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
  loreBridgeEnabled: boolean;
  loreBridgeVaultDir: string | null;
  onOpenDatabasesTab?: () => void;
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
  loreBridgeEnabled,
  loreBridgeVaultDir,
  onOpenDatabasesTab,
  aiTranslateTargetLanguage,
  setAiTranslateTargetLanguage,
}: AiTabProps) {
  const { t } = useTranslation();

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[var(--tp-radius-card)] border border-[var(--tp-b-1)] bg-[var(--tp-bg-1)] px-3.5 py-2.5 text-[13px]">
        <div className="flex min-w-0 items-center gap-2.5">
          <BookOpen className="h-4 w-4 shrink-0 text-[var(--tp-accent)]" />
          <div className="min-w-0">
            <div className="font-medium text-[var(--tp-t-1)]">
              {t("settings.ai.loreBridgeSummaryTitle")}
            </div>
            <div className="truncate text-[var(--tp-t-3)]">
              {loreBridgeEnabled
                ? (loreBridgeVaultDir || t("settings.ai.loreBridgeEnabledNoVault"))
                : t("settings.ai.loreBridgeDisabled")}
            </div>
          </div>
        </div>
        {onOpenDatabasesTab && (
          <button
            type="button"
            onClick={onOpenDatabasesTab}
            className="tp-btn inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <span>{t("settings.ai.manageInDatabases")}</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <AiModelsSection
        catalog={ai.catalog}
        engineStatus={ai.engineStatus}
        hardware={ai.hardware}
        v3Downloads={ai.v3Downloads}
        aiV3ChatModelId={aiV3ChatModelId}
        deletingModelId={ai.deletingModelId}
        onStartDownload={(modelId) => void ai.startDownload(modelId)}
        onCancelDownload={(modelId) => void ai.cancelDownload(modelId)}
        onDeleteModel={(modelId) => void ai.deleteModel(modelId)}
        onActivateModel={(modelId) => void ai.activateModel(modelId)}
        onRemoveLegacyModel={(modelId) => void ai.removeLegacyModel(modelId)}
      />

      <AiSystemSection
        hardware={ai.hardware}
        engineStatus={ai.engineStatus}
        catalog={ai.catalog}
        packProgress={ai.packProgress}
        benchmarking={ai.benchmarking}
        benchmarkResult={ai.benchmarkResult}
        benchmarkError={ai.benchmarkError}
        onRunBenchmark={() => void ai.runBenchmark()}
        onStartPackInstall={() => void ai.startPackInstall()}
        onCancelPackInstall={() => void ai.cancelPackInstall()}
        onRemovePack={() => void ai.removePack()}
      />

      <AiRuntimeSection
        aiEnabled={aiEnabled}
        setAiEnabled={setAiEnabled}
        aiPersistChats={aiPersistChats}
        setAiPersistChats={setAiPersistChats}
        aiThinkingEnabled={aiThinkingEnabled}
        setAiThinkingEnabled={setAiThinkingEnabled}
        aiRagRerankEnabled={aiRagRerankEnabled}
        setAiRagRerankEnabled={setAiRagRerankEnabled}
        rerankerStatus={ai.rerankerStatus}
        onStartRerankerDownload={() => void ai.startRerankerDownload()}
        onCancelRerankerDownload={() => void ai.cancelRerankerDownload()}
        onRemoveReranker={() => void ai.removeReranker()}
      />

      <AiEmbeddersSection
        embedderStatuses={ai.embedderStatuses}
        embedderActionError={ai.embedderActionError}
        aiRagEmbedderId={aiRagEmbedderId}
        setAiRagEmbedderId={setAiRagEmbedderId}
        onStartEmbedderDownload={(modelId) => void ai.startEmbedderDownload(modelId)}
        onCancelEmbedderDownload={() => void ai.cancelEmbedderDownload()}
        onRemoveEmbedder={(modelId) => void ai.removeEmbedder(modelId)}
      />

      <Section title={t("settings.ai.modelRouting")}>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <FormRow label={t("settings.ai.chatModel")}>
            <Select
              value={aiV3ChatModelId ?? ""}
              onChange={(val) => setAiV3ChatModelId(val || null)}
              aria-label={t("settings.ai.chatModel")}
            >
              <option value="">{t("settings.aiV3.autoModel")}</option>
              {sortCatalogModels(ai.catalog?.models ?? [])
                .filter((m) => m.downloaded && m.tier !== "smoke")
                .map((m) => (
                  <option key={`chat-${m.id}`} value={m.id}>
                    {m.name}
                  </option>
                ))}
            </Select>
          </FormRow>
          <FormRow label={t("settings.ai.rewriteTranslateModel")}>
            <Select
              value={aiV3RewriteModelId ?? ""}
              onChange={(val) => setAiV3RewriteModelId(val || null)}
              aria-label={t("settings.ai.rewriteTranslateModel")}
            >
              <option value="">{t("settings.aiV3.autoModel")}</option>
              {sortCatalogModels(ai.catalog?.models ?? [])
                .filter((m) => m.downloaded && m.tier !== "smoke")
                .map((m) => (
                  <option key={`rw-${m.id}`} value={m.id}>
                    {m.name}
                  </option>
                ))}
            </Select>
          </FormRow>
        </div>
        <FormRow
          label={t("settings.aiV3.contextSize")}
          hint={t("settings.aiV3.contextHint", {
            max: Math.round(ai.contextMax / 1024),
          })}
        >
          <Select
            value={aiV3ContextSize != null ? String(aiV3ContextSize) : ""}
            onChange={(val) =>
              setAiV3ContextSize(val ? Number(val) : null)
            }
            aria-label={t("settings.aiV3.contextSize")}
          >
            <option value="">{t("settings.aiV3.contextAuto")}</option>
            {ai.contextOptions.map((size) => (
              <option key={size} value={size}>
                {size / 1024}K
              </option>
            ))}
          </Select>
        </FormRow>
        <p className="text-[13px] mt-2" style={{ color: "var(--tp-t-4)" }}>
          {t("settings.aiV3.routingHint")}
        </p>
      </Section>

      <Section title={t("settings.ai.generationParameters")}>
        <FormRow label={t("settings.ai.memoryTurns")}>
          <Select
            value={String(aiChatHistoryLimit)}
            onChange={(val) => setAiChatHistoryLimit(Number(val))}
            aria-label={t("settings.ai.memoryTurns")}
          >
            <option value="4">{t("settings.ai.memoryTurnsOptions.4")}</option>
            <option value="10">{t("settings.ai.memoryTurnsOptions.10")}</option>
            <option value="20">{t("settings.ai.memoryTurnsOptions.20")}</option>
            <option value="40">{t("settings.ai.memoryTurnsOptions.40")}</option>
            <option value="9999">{t("settings.ai.memoryTurnsOptions.all")}</option>
          </Select>
        </FormRow>
        <FormRow label={t("settings.ai.creativity")}>
          <Select
            value={String(aiTemperature)}
            onChange={(val) => setAiTemperature(Number(val))}
            aria-label={t("settings.ai.creativity")}
          >
            <option value="0.1">{t("settings.ai.creativityOptions.0_1")}</option>
            <option value="0.4">{t("settings.ai.creativityOptions.0_4")}</option>
            <option value="0.7">{t("settings.ai.creativityOptions.0_7")}</option>
            <option value="1">{t("settings.ai.creativityOptions.1_0")}</option>
            <option value="1.4">{t("settings.ai.creativityOptions.1_4")}</option>
          </Select>
        </FormRow>
        <FormRow label={t("settings.ai.translationTargetLanguage")}>
          <Select
            value={aiTranslateTargetLanguage}
            onChange={(val) => setAiTranslateTargetLanguage(val)}
            aria-label={t("settings.ai.translationTargetLanguage")}
          >
            {TRANSLATE_LANGUAGES.map((lang) => (
              <option key={lang.code} value={lang.name}>
                {t(`languages.${lang.code}`)}
              </option>
            ))}
          </Select>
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
