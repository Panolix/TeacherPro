import { useEffect, useRef, useState } from "react";
import {
  Database,
  FileText,
  HardDrive,
  Settings as SettingsIcon,
  SlidersHorizontal,
  Sparkles,
  X,
  type LucideIcon,
} from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useAppStore } from "../store";
import { useTranslation } from "../i18n/useTranslation";
import { SubjectDbManager } from "./SubjectDbManager";
import { Button } from "./ui/Button";
import { useModalFocusTrap } from "./ui/useModalFocusTrap";
import { AdvancedTab } from "./settings/AdvancedTab";
import { AiTab } from "./settings/AiTab";
import { AppearanceTab } from "./settings/AppearanceTab";
import { BackupTab } from "./settings/BackupTab";
import { LessonsTab } from "./settings/LessonsTab";
import type { SettingsTab } from "./settings/types";
import { useAiSettings } from "./settings/useAiSettings";

interface Props {
  open: boolean;
  onClose: () => void;
}

export function SettingsModal({ open, onClose }: Props) {
  const {
    accentColor,
    setAccentColor,
    subjects,
    setSubjects,
    defaultLessonTableBodyRows,
    setDefaultLessonTableBodyRows,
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
    setLoreBridgeEnabled,
    loreBridgeVaultDir,
    setLoreBridgeVaultDir,
    loreBridgeBinaryPath,
    setLoreBridgeBinaryPath,
    loreBridgeHybrid,
    setLoreBridgeHybrid,
    loreBridgeIncludeSolutions,
    setLoreBridgeIncludeSolutions,
    aiTranslateTargetLanguage,
    setAiTranslateTargetLanguage,
    showActionButtonLabels,
    setShowActionButtonLabels,
    trashAutoClearDays,
    setTrashAutoClearDays,
    language,
    setLanguage,
  } = useAppStore(
    useShallow((s) => ({
      accentColor: s.accentColor,
      setAccentColor: s.setAccentColor,
      subjects: s.subjects,
      setSubjects: s.setSubjects,
      defaultLessonTableBodyRows: s.defaultLessonTableBodyRows,
      setDefaultLessonTableBodyRows: s.setDefaultLessonTableBodyRows,
      aiEnabled: s.aiEnabled,
      setAiEnabled: s.setAiEnabled,
      aiV3ChatModelId: s.aiV3ChatModelId,
      setAiV3ChatModelId: s.setAiV3ChatModelId,
      aiV3RewriteModelId: s.aiV3RewriteModelId,
      setAiV3RewriteModelId: s.setAiV3RewriteModelId,
      aiV3ContextSize: s.aiV3ContextSize,
      setAiV3ContextSize: s.setAiV3ContextSize,
      aiPersistChats: s.aiPersistChats,
      setAiPersistChats: s.setAiPersistChats,
      aiChatHistoryLimit: s.aiChatHistoryLimit,
      setAiChatHistoryLimit: s.setAiChatHistoryLimit,
      aiTemperature: s.aiTemperature,
      setAiTemperature: s.setAiTemperature,
      aiSystemPrompt: s.aiSystemPrompt,
      setAiSystemPrompt: s.setAiSystemPrompt,
      aiThinkingEnabled: s.aiThinkingEnabled,
      setAiThinkingEnabled: s.setAiThinkingEnabled,
      aiRagRerankEnabled: s.aiRagRerankEnabled,
      setAiRagRerankEnabled: s.setAiRagRerankEnabled,
      aiRagEmbedderId: s.aiRagEmbedderId,
      setAiRagEmbedderId: s.setAiRagEmbedderId,
      loreBridgeEnabled: s.loreBridgeEnabled,
      setLoreBridgeEnabled: s.setLoreBridgeEnabled,
      loreBridgeVaultDir: s.loreBridgeVaultDir,
      setLoreBridgeVaultDir: s.setLoreBridgeVaultDir,
      loreBridgeBinaryPath: s.loreBridgeBinaryPath,
      setLoreBridgeBinaryPath: s.setLoreBridgeBinaryPath,
      loreBridgeHybrid: s.loreBridgeHybrid,
      setLoreBridgeHybrid: s.setLoreBridgeHybrid,
      loreBridgeIncludeSolutions: s.loreBridgeIncludeSolutions,
      setLoreBridgeIncludeSolutions: s.setLoreBridgeIncludeSolutions,
      aiTranslateTargetLanguage: s.aiTranslateTargetLanguage,
      setAiTranslateTargetLanguage: s.setAiTranslateTargetLanguage,
      showActionButtonLabels: s.showActionButtonLabels,
      setShowActionButtonLabels: s.setShowActionButtonLabels,
      trashAutoClearDays: s.trashAutoClearDays,
      setTrashAutoClearDays: s.setTrashAutoClearDays,
      language: s.language,
      setLanguage: s.setLanguage,
    })),
  );

  const { t } = useTranslation();
  const [tab, setTab] = useState<SettingsTab>("appearance");
  const dialogPanelRef = useRef<HTMLDivElement | null>(null);
  useModalFocusTrap(open, dialogPanelRef);

  const ai = useAiSettings({
    active: open && tab === "ai",
    aiV3ChatModelId,
    setAiV3ChatModelId,
    aiV3RewriteModelId,
    setAiV3RewriteModelId,
    aiV3ContextSize,
    setAiV3ContextSize,
    aiRagEmbedderId,
    setAiRagEmbedderId,
  });

  // Close on Escape (capture phase so drawers underneath do not also close)
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // Let an open dropdown/listbox inside the modal handle Escape first.
        if (dialogPanelRef.current?.querySelector('[role="combobox"][aria-expanded="true"]')) {
          return;
        }
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [open, onClose]);

  if (!open) return null;

  const TABS: Array<{ key: SettingsTab; label: string; icon: LucideIcon }> = [
    { key: "appearance", label: t("settings.tabs.appearance"), icon: SettingsIcon },
    { key: "lessons", label: t("settings.tabs.lessons"), icon: FileText },
    { key: "ai", label: t("settings.tabs.aiFeatures"), icon: Sparkles },
    { key: "databases", label: t("subjectDb.tabs.databases"), icon: Database },
    { key: "backup", label: t("settings.tabs.backup"), icon: HardDrive },
    { key: "advanced", label: t("settings.tabs.advanced"), icon: SlidersHorizontal },
  ];

  return (
    <div
      className="fixed inset-0 z-[var(--tp-z-modal)] flex items-center justify-center p-6"
      onMouseDown={onClose}
      style={{ background: "rgba(0,0,0,0.6)" }}
    >
      <div
        ref={dialogPanelRef}
        role="dialog"
        aria-modal="true"
        aria-label={t("settings.title")}
        tabIndex={-1}
        className="tp-settings-modal flex flex-col overflow-hidden"
        onMouseDown={(e) => e.stopPropagation()}
        style={{
          width: "min(900px, calc(100vw - 3rem))",
          height: "min(720px, calc(100vh - 3rem))",
        }}
      >
        <div className="tp-settings-header">
          <span className="tp-settings-title">{t("settings.title")}</span>
          <button
            type="button"
            onClick={onClose}
            className="tp-settings-close"
            aria-label={t("settings.close")}
          >
            <X className="h-[18px] w-[18px]" strokeWidth={2.15} />
          </button>
        </div>

        <div className="flex flex-1 min-h-0">
          <div className="tp-settings-tabs">
            {TABS.map(({ key, label, icon: Icon }) => (
              <button
                type="button"
                key={key}
                onClick={() => setTab(key)}
                className={`tp-settings-tab ${tab === key ? "active" : ""}`}
              >
                <Icon className="w-4 h-4" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          <div className="tp-settings-content">
            {tab === "appearance" && (
              <AppearanceTab
                language={language}
                setLanguage={setLanguage}
                accentColor={accentColor}
                setAccentColor={setAccentColor}
                showActionButtonLabels={showActionButtonLabels}
                setShowActionButtonLabels={setShowActionButtonLabels}
              />
            )}

            {tab === "lessons" && (
              <LessonsTab
                defaultLessonTableBodyRows={defaultLessonTableBodyRows}
                setDefaultLessonTableBodyRows={setDefaultLessonTableBodyRows}
                subjects={subjects}
                setSubjects={setSubjects}
              />
            )}

            {tab === "ai" && (
              <AiTab
                ai={ai}
                aiEnabled={aiEnabled}
                setAiEnabled={setAiEnabled}
                aiV3ChatModelId={aiV3ChatModelId}
                setAiV3ChatModelId={setAiV3ChatModelId}
                aiV3RewriteModelId={aiV3RewriteModelId}
                setAiV3RewriteModelId={setAiV3RewriteModelId}
                aiV3ContextSize={aiV3ContextSize}
                setAiV3ContextSize={setAiV3ContextSize}
                aiPersistChats={aiPersistChats}
                setAiPersistChats={setAiPersistChats}
                aiChatHistoryLimit={aiChatHistoryLimit}
                setAiChatHistoryLimit={setAiChatHistoryLimit}
                aiTemperature={aiTemperature}
                setAiTemperature={setAiTemperature}
                aiSystemPrompt={aiSystemPrompt}
                setAiSystemPrompt={setAiSystemPrompt}
                aiThinkingEnabled={aiThinkingEnabled}
                setAiThinkingEnabled={setAiThinkingEnabled}
                aiRagRerankEnabled={aiRagRerankEnabled}
                setAiRagRerankEnabled={setAiRagRerankEnabled}
                aiRagEmbedderId={aiRagEmbedderId}
                setAiRagEmbedderId={setAiRagEmbedderId}
                loreBridgeEnabled={loreBridgeEnabled}
                setLoreBridgeEnabled={setLoreBridgeEnabled}
                loreBridgeVaultDir={loreBridgeVaultDir}
                setLoreBridgeVaultDir={setLoreBridgeVaultDir}
                loreBridgeBinaryPath={loreBridgeBinaryPath}
                setLoreBridgeBinaryPath={setLoreBridgeBinaryPath}
                loreBridgeHybrid={loreBridgeHybrid}
                setLoreBridgeHybrid={setLoreBridgeHybrid}
                loreBridgeIncludeSolutions={loreBridgeIncludeSolutions}
                setLoreBridgeIncludeSolutions={setLoreBridgeIncludeSolutions}
                aiTranslateTargetLanguage={aiTranslateTargetLanguage}
                setAiTranslateTargetLanguage={setAiTranslateTargetLanguage}
              />
            )}

            {tab === "databases" && (
              <SubjectDbManager onOpenAiSettings={() => setTab("ai")} />
            )}

            {tab === "backup" && <BackupTab />}

            {tab === "advanced" && (
              <AdvancedTab
                trashAutoClearDays={trashAutoClearDays}
                setTrashAutoClearDays={setTrashAutoClearDays}
              />
            )}
          </div>
        </div>

        <div className="tp-settings-footer">
          <span
            className="mr-auto text-[length:var(--tp-font-body-sm)]"
            style={{ color: "var(--tp-t-4)" }}
          >
            {t("settings.autosaveHint")}
          </span>
          <Button variant="primary" size="sm" onClick={onClose}>
            {t("common.done")}
          </Button>
        </div>
      </div>
    </div>
  );
}
