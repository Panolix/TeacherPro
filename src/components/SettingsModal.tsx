import { useState, useEffect, useCallback, useRef } from "react";
import {
  X,
  Settings as SettingsIcon,
  FileText,
  Sparkles,
  HardDrive,
  SlidersHorizontal,
  Minus,
  Plus,
  HardDriveDownload,
  Loader2,
  CheckCircle2,
  Database,
  Trash2,
  Gauge,
  Languages,
  type LucideIcon,
} from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { ask } from "@tauri-apps/plugin-dialog";
import { AI_CONTEXT_SIZES, useAppStore, type AccentColor } from "../store";
import { useShallow } from "zustand/react/shallow";
import { useTranslation } from "../i18n/useTranslation";
import { SubjectDbManager } from "./SubjectDbManager";
import { Button } from "./ui/Button";
import { TRANSLATE_LANGUAGES } from "../utils/translateLanguages";
import { useModalFocusTrap } from "./ui/useModalFocusTrap";
import { formatModelTier, sortCatalogModels } from "../ai/modelCatalog";
import { EMBEDDER_MODELS, DEFAULT_EMBEDDER_ID, formatModelSize } from "../utils/embedderModels";

const ACCENT_OPTIONS: Array<{ value: AccentColor; label: string; labelKey: string; color: string }> = [
  { value: "blue", label: "Blue", labelKey: "settings.accentLabels.blue", color: "#2d86a5" },
  { value: "emerald", label: "Emerald", labelKey: "settings.accentLabels.emerald", color: "#22c55e" },
  { value: "indigo", label: "Indigo", labelKey: "settings.accentLabels.indigo", color: "#3b82f6" },
  { value: "violet", label: "Violet", labelKey: "settings.accentLabels.violet", color: "#a855f7" },
  { value: "amber", label: "Amber", labelKey: "settings.accentLabels.amber", color: "#f59e0b" },
  { value: "rose", label: "Rose", labelKey: "settings.accentLabels.rose", color: "#e11d48" },
];

interface EngineStatusDto {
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

interface DownloadProgressDto {
  modelId: string;
  state: string;
  received: number;
  total: number;
  error: string | null;
}

interface CatalogModelDto {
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

interface CatalogInfoDto {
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

interface HardwareInfoDto {
  gpu: {
    name: string;
    vramMb: number;
    vendor?: string;
    unifiedMemory?: boolean;
  } | null;
  totalRamGb: number;
}

interface BenchmarkResultDto {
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

interface RerankerStatusDto {
  downloaded: boolean;
  state: string;
  received: number;
  total: number;
  sizeOnDiskBytes: number;
  error: string | null;
}

interface EmbedderModelStatusDto {
  id: string;
  downloaded: boolean;
  state: string;
  received: number;
  total: number;
  sizeOnDiskBytes: number;
  dimension: number;
  error: string | null;
}

function engineBackendLabel(variant: string | null | undefined): string {
  if (!variant) return "CPU";
  if (variant.includes("metal")) return "Metal";
  if (variant.includes("cuda")) return "CUDA";
  if (variant.includes("vulkan")) return "Vulkan";
  return "CPU";
}

const ACTIVE_DOWNLOAD_STATES = ["queued", "downloading", "verifying"];

function isActiveDownloadState(state: string | undefined): boolean {
  return state !== undefined && ACTIVE_DOWNLOAD_STATES.includes(state);
}

type SettingsTab = "appearance" | "lessons" | "ai" | "databases" | "backup" | "advanced";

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

  const [tab, setTab] = useState<SettingsTab>("appearance");

  // ===== AI runtime / model management state =====

  // P0 debug engine card (temporary — replaced by the P1 engine UI)
  const [engineStatus, setEngineStatus] = useState<EngineStatusDto | null>(null);
  const [catalog, setCatalog] = useState<CatalogInfoDto | null>(null);
  const [v3Downloads, setV3Downloads] = useState<Record<string, DownloadProgressDto>>({});
  const [hardware, setHardware] = useState<HardwareInfoDto | null>(null);
  const [packProgress, setPackProgress] = useState<DownloadProgressDto | null>(null);
  const [rerankerStatus, setRerankerStatus] = useState<RerankerStatusDto | null>(null);
  const [embedderStatuses, setEmbedderStatuses] = useState<EmbedderModelStatusDto[]>([]);
  const [embedderActionError, setEmbedderActionError] = useState<string | null>(null);
  const [deletingModelId, setDeletingModelId] = useState<string | null>(null);
  const [benchmarking, setBenchmarking] = useState(false);
  const [benchmarkResult, setBenchmarkResult] = useState<BenchmarkResultDto | null>(null);
  const [benchmarkError, setBenchmarkError] = useState<string | null>(null);

  // Polling keys derived from state: any active -> completed/cancelled/failed
  // transition changes the key and lets the polling effect clean itself up.
  const activeDownloadKey = Object.entries(v3Downloads)
    .filter(([, progress]) => isActiveDownloadState(progress.state))
    .map(([modelId]) => modelId)
    .sort()
    .join("\n");
  const packState = packProgress?.state;
  const packDownloadActive = isActiveDownloadState(packState);
  const packDownloadActiveRef = useRef(packDownloadActive);
  packDownloadActiveRef.current = packDownloadActive;
  const previousPackStateRef = useRef<string | undefined>(undefined);
  const dialogPanelRef = useRef<HTMLDivElement | null>(null);
  useModalFocusTrap(open, dialogPanelRef);

  useEffect(() => {
    if (!open || tab !== "ai") return;
    let alive = true;
    void invoke<HardwareInfoDto>("ai_hardware_info")
      .then((h) => {
        if (alive) setHardware(h);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [open, tab]);


  useEffect(() => {
    if (!open || tab !== "ai") return;
    let alive = true;
    let timeout: number | null = null;
    const tick = async () => {
      try {
        const s = await invoke<EngineStatusDto>("ai_engine_status");
        if (alive) setEngineStatus(s);
      } catch {
        /* backend not running the v3 engine commands */
      }
      try {
        const cat = await invoke<CatalogInfoDto>("ai_catalog_info");
        if (alive) setCatalog(cat);
      } catch {
        /* catalog unavailable */
      }
      if (!packDownloadActiveRef.current) {
        try {
          const p = await invoke<DownloadProgressDto>("ai_engine_pack_status");
          if (alive) setPackProgress(p);
        } catch {
          /* pack commands unavailable */
        }
      }
      try {
        const r = await invoke<RerankerStatusDto>("ai_reranker_status");
        if (alive) setRerankerStatus(r);
      } catch {
        /* reranker commands unavailable */
      }
      try {
        const models = await invoke<EmbedderModelStatusDto[]>("ai_embedder_models_status");
        if (alive) setEmbedderStatuses(models);
      } catch {
        /* embedder model commands unavailable */
      }
      // Chain the next tick only after this one finished so slow disk/IPC
      // calls cannot overlap; the fast 750 ms pack poll covers active installs.
      if (alive) {
        timeout = window.setTimeout(() => {
          timeout = null;
          void tick();
        }, 1000);
      }
    };
    void tick();
    return () => {
      alive = false;
      if (timeout !== null) {
        window.clearTimeout(timeout);
        timeout = null;
      }
    };
  }, [open, tab]);

  const startDownload = async (modelId: string) => {
    try {
      const d = await invoke<DownloadProgressDto>("ai_download_model_start", { modelId });
      setV3Downloads((prev) => ({ ...prev, [modelId]: d }));
    } catch (e) {
      setV3Downloads((prev) => ({
        ...prev,
        [modelId]: { modelId, state: "failed", received: 0, total: 0, error: String(e) },
      }));
    }
  };

  const cancelDownload = async (modelId: string) => {
    try {
      const d = await invoke<DownloadProgressDto>("ai_download_model_cancel", { modelId });
      setV3Downloads((prev) => ({ ...prev, [modelId]: d }));
    } catch (e) {
      console.error("cancel failed:", e);
    }
  };

  const deleteModel = async (modelId: string) => {
    const model = catalog?.models.find((m) => m.id === modelId);
    const confirmed = await ask(
      t("settings.aiV3.deleteConfirm", { name: model?.name ?? modelId }),
      { title: t("settings.aiV3.deleteConfirmTitle"), kind: "warning" },
    );
    if (!confirmed) return;
    setDeletingModelId(modelId);
    try {
      await invoke("ai_delete_model", { modelId });
      if (aiV3ChatModelId === modelId) setAiV3ChatModelId(null);
      if (aiV3RewriteModelId === modelId) setAiV3RewriteModelId(null);
      setV3Downloads((prev) => {
        const next = { ...prev };
        delete next[modelId];
        return next;
      });
      setEngineStatus(await invoke<EngineStatusDto>("ai_engine_status"));
      setCatalog(await invoke<CatalogInfoDto>("ai_catalog_info"));
    } catch (e) {
      console.error("delete model failed:", e);
    } finally {
      setDeletingModelId(null);
    }
  };

  const runBenchmark = async () => {
    setBenchmarking(true);
    setBenchmarkError(null);
    setBenchmarkResult(null);
    try {
      const result = await invoke<BenchmarkResultDto>("ai_benchmark", {
        modelId: aiV3ChatModelId ?? null,
        numCtx: aiV3ContextSize,
      });
      setBenchmarkResult(result);
      setEngineStatus(await invoke<EngineStatusDto>("ai_engine_status"));
      setCatalog(await invoke<CatalogInfoDto>("ai_catalog_info"));
    } catch (e) {
      setBenchmarkError(String(e));
    } finally {
      setBenchmarking(false);
    }
  };

  const removeLegacyModel = async (modelId: string) => {
    const model = catalog?.models.find((m) => m.id === modelId);
    const confirmed = await ask(
      t("settings.aiV3.removeLegacyConfirm", { name: model?.name ?? modelId }),
      { title: t("settings.aiV3.removeLegacyConfirmTitle"), kind: "warning" },
    );
    if (!confirmed) return;
    try {
      await invoke("ai_delete_legacy_model", { modelId });
      setCatalog(await invoke<CatalogInfoDto>("ai_catalog_info"));
    } catch (e) {
      console.error("remove legacy model files failed:", e);
    }
  };

  const activateModel = async (modelId: string) => {
    try {
      setEngineStatus(await invoke<EngineStatusDto>("ai_select_model", { modelId }));
      // Persisted routing: chat + rewrite default to the activated model.
      setAiV3ChatModelId(modelId);
      setAiV3RewriteModelId(modelId);
    } catch (e) {
      console.error("select model failed:", e);
    }
  };

  const refreshAfterPackChange = useCallback(async () => {
    try {
      // Restart engine so the next request picks the new backend.
      await invoke("ai_engine_stop");
      setEngineStatus(await invoke<EngineStatusDto>("ai_engine_status"));
      setCatalog(await invoke<CatalogInfoDto>("ai_catalog_info"));
    } catch {
      /* engine may not be running */
    }
  }, []);

  const startPackInstall = async () => {
    try {
      const d = await invoke<DownloadProgressDto>("ai_engine_pack_start");
      setPackProgress(d);
    } catch (e) {
      setPackProgress({
        modelId: "engine-cuda",
        state: "failed",
        received: 0,
        total: 0,
        error: String(e),
      });
    }
  };

  const cancelPackInstall = async () => {
    try {
      const p = await invoke<DownloadProgressDto>("ai_engine_pack_cancel");
      setPackProgress(p);
    } catch (e) {
      console.error("cancel pack install failed:", e);
    }
  };

  const removePack = async () => {
    try {
      // Windows locks the running llama-server/DLLs, so stop the engine
      // before deleting the pack directory.
      try { await invoke("ai_engine_stop"); } catch { /* engine may be stopped */ }
      await invoke("ai_engine_pack_remove");
      setPackProgress(null);
      await refreshAfterPackChange();
    } catch (e) {
      console.error("remove pack failed:", e);
    }
  };

  // Poll active model downloads only while the AI tab is visible. Cleanup
  // clears every pending timeout when the modal closes, the tab changes, the
  // job finishes, or the component unmounts.
  useEffect(() => {
    if (!open || tab !== "ai" || !activeDownloadKey) return;
    const modelIds = activeDownloadKey.split("\n");
    let disposed = false;
    const timeouts = new Map<string, number>();

    async function poll(modelId: string) {
      if (disposed) return;
      try {
        const d = await invoke<DownloadProgressDto>("ai_download_model_progress", { modelId });
        if (disposed) return;
        setV3Downloads((prev) => ({ ...prev, [modelId]: d }));
        if (isActiveDownloadState(d.state)) {
          const timeout = window.setTimeout(() => {
            timeouts.delete(modelId);
            void poll(modelId);
          }, 750);
          timeouts.set(modelId, timeout);
        }
      } catch {
        /* job finished and cleared */
      }
    }

    for (const modelId of modelIds) {
      void poll(modelId);
    }
    return () => {
      disposed = true;
      for (const timeout of timeouts.values()) {
        window.clearTimeout(timeout);
      }
      timeouts.clear();
    };
  }, [open, tab, activeDownloadKey]);

  // Poll the CUDA pack install with the same lifecycle guard.
  useEffect(() => {
    if (!open || tab !== "ai" || !packDownloadActive) return;
    let disposed = false;
    let timeout: number | null = null;

    async function poll() {
      if (disposed) return;
      try {
        const p = await invoke<DownloadProgressDto>("ai_engine_pack_status");
        if (disposed) return;
        setPackProgress(p);
        if (isActiveDownloadState(p.state)) {
          timeout = window.setTimeout(() => {
            timeout = null;
            void poll();
          }, 750);
        }
      } catch (e) {
        console.error("pack poll failed:", e);
      }
    }

    void poll();
    return () => {
      disposed = true;
      if (timeout !== null) {
        window.clearTimeout(timeout);
        timeout = null;
      }
    };
  }, [open, tab, packDownloadActive]);

  // Restart the engine once when an install transitions from active to
  // completed, regardless of whether the fast poll or the 1 s status tick
  // observed the completion first.
  useEffect(() => {
    const previous = previousPackStateRef.current;
    if (
      previous !== undefined &&
      isActiveDownloadState(previous) &&
      packState === "completed"
    ) {
      void refreshAfterPackChange();
    }
    previousPackStateRef.current = packState;
  }, [packState, refreshAfterPackChange]);

  const startRerankerDownload = async () => {
    try {
      const r = await invoke<RerankerStatusDto>("ai_reranker_download_start");
      setRerankerStatus(r);
    } catch (e) {
      setRerankerStatus({
        downloaded: false,
        state: "failed",
        received: 0,
        total: 0,
        sizeOnDiskBytes: 0,
        error: String(e),
      });
    }
  };

  const cancelRerankerDownload = async () => {
    try {
      await invoke("ai_reranker_download_cancel");
      setRerankerStatus(await invoke<RerankerStatusDto>("ai_reranker_status"));
    } catch (e) {
      console.error("cancel reranker download failed:", e);
    }
  };

  const removeReranker = async () => {
    try {
      await invoke("ai_reranker_remove");
      setRerankerStatus(await invoke<RerankerStatusDto>("ai_reranker_status"));
    } catch (e) {
      console.error("remove reranker failed:", e);
    }
  };

  const startEmbedderDownload = async (modelId: string) => {
    setEmbedderActionError(null);
    try {
      const models = await invoke<EmbedderModelStatusDto[]>("ai_embedder_download_start", { modelId });
      setEmbedderStatuses(models);
    } catch (e) {
      setEmbedderActionError(String(e));
    }
  };

  const cancelEmbedderDownload = async () => {
    setEmbedderActionError(null);
    try {
      await invoke("ai_embedder_download_cancel");
      setEmbedderStatuses(await invoke<EmbedderModelStatusDto[]>("ai_embedder_models_status"));
    } catch (e) {
      setEmbedderActionError(String(e));
    }
  };

  const removeEmbedder = async (modelId: string) => {
    setEmbedderActionError(null);
    try {
      const models = await invoke<EmbedderModelStatusDto[]>("ai_embedder_remove", { modelId });
      setEmbedderStatuses(models);
      if (aiRagEmbedderId === modelId) {
        const fallback = EMBEDDER_MODELS.find(
          (meta) => models.find((item) => item.id === meta.id)?.downloaded,
        );
        setAiRagEmbedderId(fallback?.id ?? null);
      }
    } catch (e) {
      setEmbedderActionError(String(e));
    }
  };

  // If no model is selected (e.g. the user removed the last selected one and
  // now downloaded another), adopt the first installed catalog model.
  useEffect(() => {
    if (!open || tab !== "ai" || aiRagEmbedderId !== null || embedderStatuses.length === 0) return;
    const downloaded = EMBEDDER_MODELS.find(
      (meta) => embedderStatuses.find((item) => item.id === meta.id)?.downloaded,
    );
    if (downloaded) setAiRagEmbedderId(downloaded.id);
  }, [open, tab, aiRagEmbedderId, embedderStatuses, setAiRagEmbedderId]);



  // Close on Escape (capture phase so drawers underneath do not also close)
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [open, onClose]);

  const selectedContextModelId =
    aiV3ChatModelId ?? catalog?.autoStartId ?? catalog?.recommendedId ?? null;
  const contextMax = Math.max(
    4096,
    catalog?.models.find((model) => model.id === selectedContextModelId)?.numCtx ??
      131072,
  );
  const contextOptions = AI_CONTEXT_SIZES.filter((size) => size <= contextMax);

  // If the user switches to a model with a smaller window, do not leave a
  // value selected that the model cannot actually use.
  useEffect(() => {
    if (aiV3ContextSize === null || aiV3ContextSize <= contextMax) return;
    const fallback =
      [...AI_CONTEXT_SIZES].reverse().find((size) => size <= contextMax) ?? null;
    setAiV3ContextSize(fallback);
  }, [aiV3ContextSize, contextMax, setAiV3ContextSize]);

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
        style={{ width: "min(900px, calc(100vw - 3rem))", height: "min(720px, calc(100vh - 3rem))" }}
      >
        <div className="tp-settings-header">
          <span className="tp-settings-title">{t("settings.title")}</span>
          <button type="button" onClick={onClose} className="tp-settings-close" aria-label={t("settings.close")}>
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-1 min-h-0">
          <div className="tp-settings-tabs">
            {TABS.map(({ key, label, icon: Icon }) => (
              <button type="button" key={key} onClick={() => setTab(key)} className={`tp-settings-tab ${tab === key ? "active" : ""}`}>
                <Icon className="w-4 h-4" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          <div className="tp-settings-content">
            {tab === "appearance" && (
              <>
                <Section title={t("settings.appearance.language")}>
                  <div className="flex gap-2">
                    <button
                      onClick={() => setLanguage("en")}
                      className={`tp-action-btn px-3 py-1.5 rounded-md text-sm font-medium ${language === "en" ? "ring-2 ring-[var(--tp-accent)]" : ""}`}
                      title={t("languages.en")}
                    >
                      🇬🇧 {t("languages.en")}
                    </button>
                    <button
                      onClick={() => setLanguage("de")}
                      className={`tp-action-btn px-3 py-1.5 rounded-md text-sm font-medium ${language === "de" ? "ring-2 ring-[var(--tp-accent)]" : ""}`}
                      title={t("languages.de")}
                    >
                      🇩🇪 {t("languages.de")}
                    </button>
                  </div>
                </Section>

                <Section title={t("settings.appearance.accentColor")}>
                  <div className="tp-color-group">
                    {ACCENT_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        onClick={() => setAccentColor(opt.value)}
                        title={t(opt.labelKey)}
                        className={`tp-color-option ${accentColor === opt.value ? "active" : ""}`}
                        style={{ background: opt.color }}
                      />
                    ))}
                    <input
                      type="color"
                      value={accentColor.startsWith("#") ? accentColor : "#2d86a5"}
                      onChange={(e) => setAccentColor(e.target.value.toLowerCase())}
                      className="tp-color-custom"
                      title={t("settings.appearance.customColor")}
                    />
                  </div>
                </Section>

                <Section title={t("settings.appearance.editorPreferences")}>
                  <ToggleRow
                    label={t("settings.appearance.showActionButtonLabels")}
                    desc={t("settings.appearance.showActionButtonLabelsDesc")}
                    value={showActionButtonLabels}
                    onChange={setShowActionButtonLabels}
                  />
                </Section>
              </>
            )}

            {tab === "lessons" && (
              <>
                <Section title={t("settings.lessons.defaultLessonSettings")}>
                  <FormRow label={t("settings.lessons.defaultTableRows")}>
                    <NumberInput
                      value={defaultLessonTableBodyRows}
                      min={1}
                      max={12}
                      onChange={setDefaultLessonTableBodyRows}
                    />
                  </FormRow>
                </Section>

                <Section title={t("settings.lessons.subjects")}>
                  {subjects.length === 0 && (
                    <p className="text-[12px] mb-2" style={{ color: "var(--tp-t-3)" }}>
                      {t("settings.lessons.subjectsHint")}
                    </p>
                  )}
                  <div className="flex flex-col gap-2">
                    {subjects.map((s, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <input
                          type="color"
                          value={s.color}
                          onChange={(e) => {
                            const next = subjects.map((x, i) => (i === idx ? { ...x, color: e.target.value } : x));
                            setSubjects(next);
                          }}
                          className="h-8 w-9 cursor-pointer rounded border border-[var(--tp-b-1)] bg-transparent p-0.5 shrink-0"
                        />
                        <input
                          type="text"
                          className="tp-input flex-1"
                          placeholder={t("settings.lessons.egMathematics")}
                          value={s.name}
                          onChange={(e) => {
                            const next = subjects.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x));
                            setSubjects(next);
                          }}
                        />
                        <button
                          onClick={() => setSubjects(subjects.filter((_, i) => i !== idx))}
                          className="h-8 w-8 inline-flex items-center justify-center rounded-md text-[var(--tp-t-3)] hover:text-red-400 hover:bg-[var(--tp-bg-4)]"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                  {subjects.length < 4 && (
                    <button
                      onClick={() => setSubjects([...subjects, { name: "", color: "#6366f1" }])}
                      className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[12px] font-medium transition-colors hover:brightness-125"
                      style={{ background: "var(--tp-bg-3)", border: "1px solid var(--tp-b-2)", color: "var(--tp-t-2)" }}
                    >
                      <Plus className="w-3.5 h-3.5" /> {t("settings.lessons.addSubject")}
                    </button>
                  )}
                </Section>
              </>
            )}

            {tab === "ai" && (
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
                                <span className="shrink-0 rounded-full px-1.5 py-0.5 text-[11px]" style={{ background: "var(--tp-accent)", color: "#fff" }}>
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
                                <span className="inline-flex items-center gap-1 text-[11px] font-medium" style={{ color: "var(--tp-accent)" }}>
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
                              {model.mtpAvailable && !model.mtpDownloaded && (
                                isActive ? (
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
                                )
                              )}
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
                            <span className="shrink-0 inline-flex items-center gap-1.5 text-[11px]" style={{ color: "var(--tp-t-4)" }}>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" /> {t("settings.aiV3.verifying")}
                            </span>
                          ) : isActive ? (
                            <div className="shrink-0 flex items-center gap-2">
                              <div className="w-24 h-1.5 rounded-full overflow-hidden" style={{ background: "var(--tp-bg-1)" }}>
                                <div className="h-full rounded-full" style={{ width: `${pct}%`, background: "var(--tp-accent)" }} />
                              </div>
                              <span className="text-[11px]" style={{ color: "var(--tp-t-4)" }}>{pct}%</span>
                              <button className="tp-btn" onClick={() => void cancelDownload(model.id)}>
                                {t("settings.aiV3.cancel")}
                              </button>
                            </div>
                          ) : (
                            <button
                              className="tp-btn shrink-0 inline-flex items-center gap-1.5"
                              onClick={() => void startDownload(model.id)}
                            >
                              <HardDriveDownload className="w-3.5 h-3.5" /> {t("settings.aiV3.download")}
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
                          {dl?.error && (
                            <span className="text-[11px] text-red-400">{dl.error}</span>
                          )}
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
                        backend: engineBackendLabel(
                          engineStatus?.variant ?? catalog?.engineVariant,
                        ),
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
                    {benchmarkError && (
                      <span className="text-[11px] text-red-400">{benchmarkError}</span>
                    )}
                  </div>

                  {catalog?.cudaPackAvailable &&
                    (hardware?.gpu?.vendor === "nvidia" ||
                      catalog.cudaPackInstalled) && (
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
                          <div className="w-24 h-1.5 rounded-full overflow-hidden" style={{ background: "var(--tp-bg-1)" }}>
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
                          <button
                            className="tp-btn"
                            onClick={() => void cancelPackInstall()}
                          >
                            {t("settings.aiV3.cancel")}
                          </button>
                        </div>
                      ) : (
                        <button
                          className="tp-btn shrink-0 inline-flex items-center gap-1.5"
                          onClick={() => void startPackInstall()}
                        >
                          <HardDriveDownload className="w-3.5 h-3.5" /> {t("settings.aiV3.installPack")}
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
                  {(aiRagRerankEnabled || rerankerStatus?.downloaded || (rerankerStatus && ["queued", "downloading", "verifying"].includes(rerankerStatus.state))) && (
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
                          <div className="w-24 h-1.5 rounded-full overflow-hidden" style={{ background: "var(--tp-bg-1)" }}>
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
                          <button
                            className="tp-btn"
                            onClick={() => void cancelRerankerDownload()}
                          >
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
                                  title={
                                    otherActive ? t("settings.ai.embedder.busy") : undefined
                                  }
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
                        <option key={lang.code} value={lang.name}>{t(`languages.${lang.code}`)}</option>
                      ))}
                    </select>
                  </FormRow>
                  <FormRow label={t("settings.ai.customAiPersonality")} hint={t("settings.ai.customAiPersonalityHint")}>
                    <textarea
                      className="tp-input"
                      placeholder={t("settings.ai.customAiPersonalityPlaceholder")}
                      value={aiSystemPrompt}
                      onChange={(e) => setAiSystemPrompt(e.target.value)}
                      style={{ height: "auto", minHeight: 90, padding: "10px 12px", resize: "vertical" }}
                    />
                  </FormRow>
                </Section>

              </>
            )}

            {tab === "databases" && (
              <SubjectDbManager onOpenAiSettings={() => setTab("ai")} />
            )}

            {tab === "backup" && (
              <Section title={t("settings.backup.vaultBackup")}>
                <p className="text-[13px]" style={{ color: "var(--tp-t-3)" }}>
                  {t("settings.backup.descriptionBefore")}{" "}
                  <code style={{ background: "var(--tp-bg-3)", padding: "2px 6px", borderRadius: 4, fontSize: 12 }}>
                    .teacherpro/ui-settings.backup.json
                  </code>
                  . {t("settings.backup.descriptionAfter")}
                </p>
              </Section>
            )}

            {tab === "advanced" && (
              <>
                <Section title={t("settings.advanced.trash")}>
                  <div className="tp-form-row">
                    <label className="tp-form-label">{t("settings.advanced.autoClearTrash")}</label>
                    <div className="flex items-center gap-3">
                      <select
                        value={trashAutoClearDays === null ? "never" : String(trashAutoClearDays)}
                        onChange={(e) => {
                          const val = e.target.value;
                          setTrashAutoClearDays(val === "never" ? null : parseInt(val, 10));
                        }}
                        className="tp-input"
                      >
                        <option value="never">{t("settings.advanced.trashOptions.never")}</option>
                        <option value="7">{t("settings.advanced.trashOptions.after7")}</option>
                        <option value="14">{t("settings.advanced.trashOptions.after14")}</option>
                        <option value="30">{t("settings.advanced.trashOptions.after30")}</option>
                        <option value="90">{t("settings.advanced.trashOptions.after90")}</option>
                      </select>
                    </div>
                    <span className="tp-form-hint">
                      {t("settings.advanced.autoClearTrashHint")}
                    </span>
                  </div>
                </Section>
              </>
            )}
          </div>
        </div>

        <div className="tp-settings-footer">
          <span
            className="mr-auto text-[var(--tp-font-body-sm)]"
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

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="tp-settings-section">
      <div className="tp-section-title">{title}</div>
      {children}
    </div>
  );
}

function FormRow({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="tp-form-row">
      <label className="tp-form-label">{label}</label>
      {children}
      {hint && <span className="tp-form-hint">{hint}</span>}
    </div>
  );
}

function ToggleRow({
  label,
  desc,
  value,
  onChange,
}: {
  label: string;
  desc?: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="tp-toggle-row">
      <div className="flex flex-col gap-0.5 min-w-0 pr-3">
        <span className="text-[13px] font-medium" style={{ color: "var(--tp-t-1)" }}>{label}</span>
        {desc && <span className="text-[12px]" style={{ color: "var(--tp-t-4)" }}>{desc}</span>}
      </div>
      <button
        type="button"
        onClick={() => onChange(!value)}
        className={`tp-toggle ${value ? "active" : ""}`}
        aria-label={label}
        aria-pressed={value}
      />
    </div>
  );
}

function NumberInput({ value, min, max, onChange }: { value: number; min: number; max: number; onChange: (n: number) => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-2">
      <button onClick={() => onChange(Math.max(min, value - 1))} className="tp-num-btn" type="button">
        <Minus className="w-3.5 h-3.5" />
      </button>
      <input
        type="number"
        value={value}
        min={min}
        max={max}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (!Number.isNaN(n)) onChange(Math.min(max, Math.max(min, n)));
        }}
        className="tp-input tp-num-input"
      />
      <button onClick={() => onChange(Math.min(max, value + 1))} className="tp-num-btn" type="button">
        <Plus className="w-3.5 h-3.5" />
      </button>
      <span className="text-[11px]" style={{ color: "var(--tp-t-4)" }}>{t("common.range", { min, max })}</span>
    </div>
  );
}
