import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ask } from "@tauri-apps/plugin-dialog";
import { alertT } from "../../store/helpers";
import { AI_CONTEXT_SIZES } from "../../store";
import { useTranslation } from "../../i18n/useTranslation";
import {
  EMBEDDER_MODELS,
  isActiveDownloadState,
  type EmbedderModelStatusDto,
} from "../../utils/embedderModels";
import type {
  BenchmarkResultDto,
  CatalogInfoDto,
  DownloadProgressDto,
  EngineStatusDto,
  HardwareInfoDto,
  RerankerStatusDto,
} from "./types";

interface UseAiSettingsParams {
  active: boolean;
  aiV3ChatModelId: string | null;
  setAiV3ChatModelId: (id: string | null) => void;
  aiV3RewriteModelId: string | null;
  setAiV3RewriteModelId: (id: string | null) => void;
  aiV3ContextSize: number | null;
  setAiV3ContextSize: (size: number | null) => void;
  aiRagEmbedderId: string | null;
  setAiRagEmbedderId: (id: string | null) => void;
}

export function useAiSettings({
  active,
  aiV3ChatModelId,
  setAiV3ChatModelId,
  aiV3RewriteModelId,
  setAiV3RewriteModelId,
  aiV3ContextSize,
  setAiV3ContextSize,
  aiRagEmbedderId,
  setAiRagEmbedderId,
}: UseAiSettingsParams) {
  const { t } = useTranslation();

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

  useEffect(() => {
    if (!active) return;
    let alive = true;
    void invoke<HardwareInfoDto>("ai_hardware_info")
      .then((h) => {
        if (alive) setHardware(h);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [active]);

  const hasActiveWorkRef = useRef(false);
  hasActiveWorkRef.current =
    Boolean(activeDownloadKey) ||
    packDownloadActive ||
    isActiveDownloadState(rerankerStatus?.state) ||
    embedderStatuses.some((item) => isActiveDownloadState(item.state)) ||
    engineStatus?.state === "starting" ||
    engineStatus?.state === "stopping";

  useEffect(() => {
    if (!active) return;
    let alive = true;
    let timeout: number | null = null;
    const tick = async () => {
      let activeNow = hasActiveWorkRef.current;
      try {
        const s = await invoke<EngineStatusDto>("ai_engine_status");
        if (alive) setEngineStatus(s);
        if (s?.state === "starting" || s?.state === "stopping") activeNow = true;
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
          if (isActiveDownloadState(p?.state)) activeNow = true;
        } catch {
          /* pack commands unavailable */
        }
      } else {
        activeNow = true;
      }
      try {
        const r = await invoke<RerankerStatusDto>("ai_reranker_status");
        if (alive) setRerankerStatus(r);
        if (isActiveDownloadState(r?.state)) activeNow = true;
      } catch {
        /* reranker commands unavailable */
      }
      try {
        const models = await invoke<EmbedderModelStatusDto[]>("ai_embedder_models_status");
        if (alive) setEmbedderStatuses(models);
        if (models.some((item) => isActiveDownloadState(item.state))) activeNow = true;
      } catch {
        /* embedder model commands unavailable */
      }
      // Idle tabs do zero polling (eliminating 5 sync FS walks/sec); only reschedule while work is active.
      if (alive && activeNow) {
        timeout = window.setTimeout(() => {
          timeout = null;
          void tick();
        }, 1250);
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
  }, [active, activeDownloadKey, packDownloadActive, rerankerStatus?.state]);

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
      alertT("alerts.aiActionFailed", { error: String(e) });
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
      alertT("alerts.aiActionFailed", { error: String(e) });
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
      alertT("alerts.aiActionFailed", { error: String(e) });
    }
  };

  const activateModel = async (modelId: string) => {
    try {
      setEngineStatus(await invoke<EngineStatusDto>("ai_select_model", { modelId }));
      setAiV3ChatModelId(modelId);
      setAiV3RewriteModelId(modelId);
    } catch (e) {
      console.error("select model failed:", e);
      alertT("alerts.aiActionFailed", { error: String(e) });
    }
  };

  const refreshAfterPackChange = useCallback(async () => {
    try {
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
      alertT("alerts.aiActionFailed", { error: String(e) });
    }
  };

  const removePack = async () => {
    try {
      try {
        await invoke("ai_engine_stop");
      } catch {
        /* engine may be stopped */
      }
      await invoke("ai_engine_pack_remove");
      setPackProgress(null);
      await refreshAfterPackChange();
    } catch (e) {
      console.error("remove pack failed:", e);
      alertT("alerts.aiActionFailed", { error: String(e) });
    }
  };

  useEffect(() => {
    if (!active || !activeDownloadKey) return;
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
  }, [active, activeDownloadKey]);

  useEffect(() => {
    if (!active || !packDownloadActive) return;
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
  }, [active, packDownloadActive]);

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
      alertT("alerts.aiActionFailed", { error: String(e) });
    }
  };

  const removeReranker = async () => {
    try {
      await invoke("ai_reranker_remove");
      setRerankerStatus(await invoke<RerankerStatusDto>("ai_reranker_status"));
    } catch (e) {
      console.error("remove reranker failed:", e);
      alertT("alerts.aiActionFailed", { error: String(e) });
    }
  };

  const startEmbedderDownload = async (modelId: string) => {
    setEmbedderActionError(null);
    try {
      const models = await invoke<EmbedderModelStatusDto[]>("ai_embedder_download_start", {
        modelId,
      });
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

  useEffect(() => {
    if (!active || aiRagEmbedderId !== null || embedderStatuses.length === 0) return;
    const downloaded = EMBEDDER_MODELS.find(
      (meta) => embedderStatuses.find((item) => item.id === meta.id)?.downloaded,
    );
    if (downloaded) setAiRagEmbedderId(downloaded.id);
  }, [active, aiRagEmbedderId, embedderStatuses, setAiRagEmbedderId]);

  const selectedContextModelId =
    aiV3ChatModelId ?? catalog?.autoStartId ?? catalog?.recommendedId ?? null;
  const contextMax = Math.max(
    4096,
    catalog?.models.find((model) => model.id === selectedContextModelId)?.numCtx ?? 131072,
  );
  const contextOptions = AI_CONTEXT_SIZES.filter((size) => size <= contextMax);

  useEffect(() => {
    if (aiV3ContextSize === null || aiV3ContextSize <= contextMax) return;
    const fallback =
      [...AI_CONTEXT_SIZES].reverse().find((size) => size <= contextMax) ?? null;
    setAiV3ContextSize(fallback);
  }, [aiV3ContextSize, contextMax, setAiV3ContextSize]);

  return {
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
  };
}

export type AiSettingsController = ReturnType<typeof useAiSettings>;
