import { useState, useEffect, useCallback, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { mkdir } from "@tauri-apps/plugin-fs";
import { join } from "@tauri-apps/api/path";
import { ask, open as openFileDialog } from "@tauri-apps/plugin-dialog";
import {
  Folder, Trash2, RefreshCw, AlertCircle, CheckCircle2,
  Loader2, Database, Plus, ChevronDown, ChevronRight, Upload, FolderPlus,
  File, BookOpen, SlidersHorizontal, X,
} from "lucide-react";
import { useAppStore, type SubjectDbInfo, type SubjectDbFile } from "../store";
import { useShallow } from "zustand/react/shallow";
import { useTranslation } from "../i18n/useTranslation";
import { OcrReview, type PdfSource } from "./OcrReview";
import { OcrEngineSelect, type OcrMode, type OcrStatus } from "./OcrEngineSelect";
import { getOcrModeLabel } from "./ocrEngineOptions";
import { Button } from "./ui/Button";
import { AiLoreBridgeSection } from "./settings/AiLoreBridgeSection";
import { ToggleRow } from "./settings/SettingsPrimitives";
import { isValidVaultEntryName } from "../utils/lessonFileName";
import {
  embedderMeta,
  isActiveDownloadState,
  type EmbedderModelStatusDto,
} from "../utils/embedderModels";

interface ImportResult {
  total_chunks: number;
  processed_files: number;
  errors: string[];
  cancelled?: boolean;
  coverage?: Array<[string, {
    physical_pages: number;
    digital_text_pages: number;
    extraction_failed_pages: number;
    ocr_text_pages: number;
    ocr_failed_pages: number;
    no_text_pages: number;
    review_pages?: number[];
  }]>;
}

interface ResetPreview {
  needsReset: boolean;
  loreBooks: Array<{
    subject: string;
    grade: string;
    topic: string;
    filename: string;
  }>;
}

interface AddingState {
  type: "subject" | "grade" | "topic";
  subject?: string;
  grade?: string;
}

interface ProgressEvent {
  phase: string;
  filename?: string;
  subject?: string;
  page?: number;
  totalPages?: number;
}

interface LoreBookPreview {
  slug: string;
  title: string;
  subject: string;
  language: string | null;
  grades: string[];
  pageCount: number | null;
  unitCount: number;
}

interface LoreImportResult {
  chunks: number;
  units: number;
}

interface SubjectDbManagerProps {
  onOpenAiSettings?: () => void;
}

export function SubjectDbManager({ onOpenAiSettings }: SubjectDbManagerProps) {
  const { t } = useTranslation();
  const {
    vaultPath,
    subjectDatabases,
    setSubjectDatabases,
    aiRagEmbedderId,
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
  } = useAppStore(
    useShallow((s) => ({
      vaultPath: s.vaultPath,
      subjectDatabases: s.subjectDatabases,
      setSubjectDatabases: s.setSubjectDatabases,
      aiRagEmbedderId: s.aiRagEmbedderId,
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
    })),
  );
  const [importing, setImporting] = useState<"scan" | "lore" | null>(null);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const [recheckPdfs, setRecheckPdfs] = useState(false);
  const [scanOptionsOpen, setScanOptionsOpen] = useState(false);
  const [review, setReview] = useState<PdfSource | null>(null);
  const [reviewed, setReviewed] = useState<string | null>(null);
  const [ocr, setOcr] = useState<OcrStatus | null>(null);
  const [ocrChoice, setOcrChoice] = useState<OcrMode | null>(null);
  const ocrMode = ocrChoice ?? "auto";
  useEffect(() => {
    let disposed = false;
    void invoke<OcrStatus>("subject_db_ocr_status").then((status) => {
      if (!disposed) setOcr(status);
    }).catch(() => { /* OCR is optional; digital PDF imports remain available. */ });
    return () => { disposed = true; };
  }, []);
  const incomplete = importResult?.coverage?.filter(([, report]) => report.ocr_failed_pages > 0) ?? [];
  const needsReview = importResult?.coverage?.some(([, report]) => report.review_pages?.length);
  const [error, setError] = useState<string | null>(null);
  const [expandedSubjects, setExpandedSubjects] = useState<Record<string, boolean>>({});
  const [expandedGrades, setExpandedGrades] = useState<Record<string, boolean>>({});
  const [expandedTopics, setExpandedTopics] = useState<Record<string, boolean>>({});
  const [adding, setAdding] = useState<AddingState | null>(null);
  const [inputValue, setInputValue] = useState("");
  const [progressMsg, setProgressMsg] = useState<string | null>(null);
  const [embedderStatuses, setEmbedderStatuses] = useState<EmbedderModelStatusDto[]>([]);
  const [loreBookDir, setLoreBookDir] = useState<string | null>(null);
  const [lorePreview, setLorePreview] = useState<LoreBookPreview | null>(null);
  const [loreSubject, setLoreSubject] = useState("");
  const [loreGrade, setLoreGrade] = useState("");
  const [loreTopic, setLoreTopic] = useState("Lore");
  const [loreFilename, setLoreFilename] = useState("");
  const unlistenRef = useRef<UnlistenFn | null>(null);

  const toggleSubject = (name: string) =>
    setExpandedSubjects((prev) => ({ ...prev, [name]: !prev[name] }));
  const toggleGrade = (key: string) =>
    setExpandedGrades((prev) => ({ ...prev, [key]: !prev[key] }));
  const toggleTopic = (key: string) =>
    setExpandedTopics((prev) => ({ ...prev, [key]: !prev[key] }));

  const fetchDatabases = useCallback(async () => {
    if (!vaultPath) return;
    try {
      const dbs = await invoke<SubjectDbInfo[]>("subject_db_list", { vaultPath });
      setSubjectDatabases(dbs);
    } catch (e) { setError(String(e)); }
  }, [vaultPath, setSubjectDatabases]);

  useEffect(() => {
    fetchDatabases();
  }, [fetchDatabases]);

  // ── Progress listener ──
  useEffect(() => {
    let disposed = false;
    const setup = async () => {
      const unlistenProgress = await listen<ProgressEvent>("subject-db-progress", (event) => {
        const p = event.payload;
        if (p.phase === "subject") {
          setProgressMsg(`📁 ${p.subject}`);
        } else if (p.phase === "file") {
          setProgressMsg(`📄 ${p.filename}  (${p.subject || ""})`);
        } else if (p.phase === "ocr") {
          setProgressMsg(`🔍 ${p.filename} (${p.page}/${p.totalPages})`);
        }
      });
      if (disposed) {
        unlistenProgress();
        return;
      }
      unlistenRef.current = unlistenProgress;
    };
    void setup();
    return () => {
      disposed = true;
      unlistenRef.current?.();
      unlistenRef.current = null;
    };
  }, []);

  // Keep the knowledge-base model banner in sync with Settings → AI (where
  // downloads are started/cancelled); polling only while this tab is open.
  useEffect(() => {
    let disposed = false;
    const refresh = async () => {
      try {
        const models = await invoke<EmbedderModelStatusDto[]>("ai_embedder_models_status");
        if (!disposed) setEmbedderStatuses(models);
      } catch {
        /* embedder commands unavailable */
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 1500);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, []);

  // ── Scan & Import ──
  const confirmLoreResetIfNeeded = async (): Promise<ResetPreview["loreBooks"] | null> => {
    const preview = await invoke<ResetPreview>("subject_db_reset_preview", { vaultPath });
    if (!preview.needsReset || preview.loreBooks.length === 0) return [];
    const books = preview.loreBooks
      .map((book) => `• ${book.subject} > ${book.grade} > ${book.topic} > ${book.filename}`)
      .join("\n");
    const confirmed = await ask(
      t("subjectDb.loreResetConfirm", {
        count: preview.loreBooks.length,
        books,
      }),
      {
        title: t("subjectDb.loreResetTitle"),
        kind: "warning",
        okLabel: t("subjectDb.loreResetConfirmAction"),
        cancelLabel: t("common.cancel"),
      },
    );
    return confirmed ? preview.loreBooks : null;
  };

  const handleScanImport = async () => {
    if (!vaultPath) return;
    setImporting("scan");
    setReviewed(null);
    setImportResult(null);
    setError(null);
    setProgressMsg(t("subjectDb.importing"));
    try {
      const confirmedLoreBooks = await confirmLoreResetIfNeeded();
      if (!confirmedLoreBooks) return;
      const result = await invoke<ImportResult>("subject_db_scan_import", {
        vaultPath,
        confirmedLoreBooks,
        recheckPdfs,
        ocrMode: ocr ? ocrMode : undefined,
      });
      setRecheckPdfs(false);
      setImportResult(result);
      await fetchDatabases();
    } catch (e) { setError(String(e)); }
    finally { setImporting(null); setProgressMsg(null); }
  };

  const handleCancelImport = async () => {
    try {
      await invoke("subject_db_cancel_scan");
    } catch (e) {
      console.error("Failed to cancel SubjectDB import:", e);
    }
  };

  // ── Import Lore book output ──
  const pickLoreBook = async () => {
    setError(null);
    setImportResult(null);
    try {
      const selected = await openFileDialog({ directory: true, multiple: false });
      if (!selected || Array.isArray(selected)) return;
      const preview = await invoke<LoreBookPreview>("subject_db_lore_preview", {
        bookDir: selected,
      });
      setLoreBookDir(selected);
      setLorePreview(preview);
      setLoreSubject(preview.subject || preview.title || "");
      setLoreGrade(preview.grades.join("-") || "");
      setLoreTopic("Lore");
      setLoreFilename(`${preview.slug || "lore-book"}.lore`);
    } catch (e) {
      setError(String(e));
    }
  };

  const cancelLoreForm = () => {
    setLoreBookDir(null);
    setLorePreview(null);
  };

  const handleImportLore = async () => {
    if (!vaultPath || !loreBookDir || !lorePreview) return;
    const subject = loreSubject.trim();
    const grade = loreGrade.trim();
    const topic = loreTopic.trim();
    const filename = loreFilename.trim();
    if (![subject, grade, topic, filename].every(isValidVaultEntryName)) {
      setError(t("alerts.invalidFolderName"));
      return;
    }
    setImporting("lore");
    setImportResult(null);
    setError(null);
    setProgressMsg(t("subjectDb.importingLore"));
    try {
      const confirmedLoreBooks = await confirmLoreResetIfNeeded();
      if (!confirmedLoreBooks) return;
      const res = await invoke<LoreImportResult>("subject_db_import_lore", {
        vaultPath,
        subject,
        grade,
        topic,
        filename,
        bookDir: loreBookDir,
        confirmedLoreBooks,
      });
      setImportResult({ total_chunks: res.chunks, processed_files: 1, errors: [] });
      setLoreBookDir(null);
      setLorePreview(null);
      setExpandedSubjects((prev) => ({ ...prev, [subject]: true }));
      setExpandedGrades((prev) => ({ ...prev, [`${subject}::${grade}`]: true }));
      setExpandedTopics((prev) => ({ ...prev, [`${subject}::${grade}::${topic}`]: true }));
      await fetchDatabases();
    } catch (e) {
      const msg = String(e);
      if (!msg.toLowerCase().includes("cancelled")) setError(msg);
    } finally {
      setImporting(null);
      setProgressMsg(null);
    }
  };

  // ── Pick & copy PDFs (all levels) ──
  const pickPdfs = async () => {
    const selected = await openFileDialog({
      multiple: true,
      filters: [{ name: "PDF files", extensions: ["pdf"] }],
    });
    return selected ? (Array.isArray(selected) ? selected : [selected]) : null;
  };

  const handleAddPdfsToTopic = async (subject: string, grade: string, topic: string) => {
    if (!vaultPath) return;
    setError(null);
    const paths = await pickPdfs();
    if (!paths) return;
    try {
      await invoke("subject_db_add_pdfs", { vaultPath, subject, grade, topic, filePaths: paths });
    } catch (e) { setError(String(e)); }
    finally { await fetchDatabases(); }
  };

  const handleAddPdfsToGrade = async (subject: string, grade: string) => {
    if (!vaultPath) return;
    setError(null);
    const paths = await pickPdfs();
    if (!paths) return;
    try {
      await invoke("subject_db_add_pdfs", {
        vaultPath, subject, grade, topic: null as string | null, filePaths: paths,
      });
    } catch (e) { setError(String(e)); }
    finally { await fetchDatabases(); }
  };

  const handleAddPdfsToSubject = async (subject: string) => {
    if (!vaultPath) return;
    setError(null);
    const paths = await pickPdfs();
    if (!paths) return;
    try {
      await invoke("subject_db_add_pdfs", {
        vaultPath, subject, grade: null as string | null, topic: null as string | null, filePaths: paths,
      });
    } catch (e) { setError(String(e)); }
    finally { await fetchDatabases(); }
  };

  // ── Add folder inline ──
  const startAdding = (state: AddingState) => {
    setAdding(state);
    setInputValue("");
    if (state.subject) {
      const subject = state.subject;
      setExpandedSubjects((prev) => ({ ...prev, [subject]: true }));
      if (state.grade) {
        const gradeKey = `${subject}::${state.grade}`;
        setExpandedGrades((prev) => ({ ...prev, [gradeKey]: true }));
      }
    }
  };
  const cancelAdding = () => { setAdding(null); setInputValue(""); };

  const confirmAdd = async () => {
    if (!vaultPath || !adding || !inputValue.trim()) return;
    setError(null);
    try {
      const name = inputValue.trim();
      if (!isValidVaultEntryName(name)) {
        setError(t("alerts.invalidFolderName"));
        return;
      }
      if (adding.type === "subject") {
        await mkdir(await join(vaultPath, "SubjectDBs", name), { recursive: true });
        setExpandedSubjects((prev) => ({ ...prev, [name]: true }));
      } else if (adding.type === "grade" && adding.subject) {
        await mkdir(await join(vaultPath, "SubjectDBs", adding.subject, name), { recursive: true });
        setExpandedGrades((prev) => ({ ...prev, [`${adding.subject}::${name}`]: true }));
      } else if (adding.type === "topic" && adding.subject && adding.grade) {
        await mkdir(await join(vaultPath, "SubjectDBs", adding.subject, adding.grade, name), { recursive: true });
      }
      cancelAdding();
      await fetchDatabases();
    } catch (e) { setError(String(e)); }
  };

  // ── Delete ──
  // window.confirm is unreliable in the Tauri webview — use the native
  // dialog plugin for destructive confirmations.
  const confirmDelete = useCallback(async (name: string) => {
    return ask(t("subjectDb.deleteConfirmNamed", { name }), {
      title: t("subjectDb.deleteConfirmTitle"),
      kind: "warning",
    });
  }, [t]);

  const handleDeleteFile = async (subject: string, grade: string | null, topic: string | null, filename: string) => {
    if (!vaultPath) return;
    if (!(await confirmDelete(filename))) return;
    setError(null);
    try {
      await invoke("subject_db_delete_file", {
        vaultPath, subject, grade, topic, filename,
      });
      await fetchDatabases();
    } catch (e) { setError(String(e)); }
  };
  const handleDeleteTopic = async (s: string, g: string, t: string) => {
    if (!vaultPath) return;
    if (!(await confirmDelete(`${s} / ${g} / ${t}`))) return;
    setError(null);
    try { await invoke("subject_db_delete", { vaultPath, subject: s, grade: g, topic: t }); await fetchDatabases(); }
    catch (e) { setError(String(e)); }
  };
  const handleDeleteGrade = async (s: string, g: string) => {
    if (!vaultPath) return;
    if (!(await confirmDelete(`${s} / ${g}`))) return;
    setError(null);
    try { await invoke("subject_db_delete", { vaultPath, subject: s, grade: g, topic: null }); await fetchDatabases(); }
    catch (e) { setError(String(e)); }
  };
  const handleDeleteSubject = async (s: string) => {
    if (!vaultPath) return;
    if (!(await confirmDelete(s))) return;
    setError(null);
    try { await invoke("subject_db_delete", { vaultPath, subject: s, grade: null, topic: null }); await fetchDatabases(); }
    catch (e) { setError(String(e)); }
  };

  // ── Render file line ──
  const renderFileRow = (
    file: SubjectDbFile,
    key: string,
    subject: string,
    grade: string | null = null,
    topic: string | null = null,
  ) => (
    <div key={key} className="flex items-center justify-between px-3 py-1.5 gap-2">
      <div className="flex items-center gap-2 min-w-0">
        <File className="w-3.5 h-3.5 shrink-0 text-[var(--tp-t-3)]" />
        <span className="text-[13px] text-[var(--tp-t-1)] truncate">{file.name}</span>
        {file.is_embedded && (
          <span className="text-[13px] text-emerald-400 shrink-0">{t("subjectDb.embedded")}</span>
        )}
        {!file.is_embedded && (
          <span className="text-[13px] text-amber-400 shrink-0">{t("subjectDb.pending")}</span>
        )}
      </div>
      <div className="flex items-center gap-0.5 shrink-0">
        {file.is_embedded && /\.pdf$/i.test(file.name) && (
          <button className="tp-btn" disabled={!!importing} onClick={() => {
            setProgressMsg(null);
            setReviewed(null);
            setReview({ subject, grade, topic, filename: file.name });
          }}>{t("subjectDb.reviewOcr")}</button>
        )}
        <button onClick={() => handleDeleteFile(subject, grade, topic, file.name)}
          className="h-7 w-7 inline-flex items-center justify-center rounded-md text-[var(--tp-t-3)] hover:text-red-400 hover:bg-red-900/20 transition-colors"
          title={t("common.delete")}>
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );

  const selectedEmbedderMeta = embedderMeta(aiRagEmbedderId);
  const selectedEmbedderStatus = embedderStatuses.find((item) => item.id === aiRagEmbedderId);
  const embedderStatusKnown = embedderStatuses.length > 0;
  const embedderReady = !!selectedEmbedderStatus?.downloaded;
  const selectedEmbedderActive = isActiveDownloadState(selectedEmbedderStatus?.state);
  const embedderPct =
    selectedEmbedderStatus && selectedEmbedderStatus.total > 0
      ? Math.min(100, Math.round((selectedEmbedderStatus.received / selectedEmbedderStatus.total) * 100))
      : 0;
  const loreFormValid =
    !!lorePreview &&
    [loreSubject, loreGrade, loreTopic, loreFilename].every((value) =>
      isValidVaultEntryName(value.trim()),
    );

  if (!vaultPath) {
    return <div className="flex items-center justify-center h-32 text-[13px] text-[var(--tp-t-3)]">{t("subjectDb.noVault")}</div>;
  }

  if (review) return <OcrReview vaultPath={vaultPath} source={review} progress={progressMsg} status={ocr} initialMode={ocrMode} onClose={updated => {
    if (updated) {
      setImportResult(null);
      setReviewed(review.filename);
      void fetchDatabases();
    }
    setReview(null);
  }} />;

  const selectedOcrLabel = getOcrModeLabel(ocr, ocrMode, t);
  const hasOcrWarning = !!ocr && ((!ocr.rapid && !ocr.languages) || ocr.renderer === "Embedded");

  return (
    <div>
      {/* Live Lore Bridge setup (right alongside Knowledge Databases & Lore import) */}
      <div className="mb-4 rounded-[var(--tp-radius-card)] border border-[var(--tp-b-1)] bg-[var(--tp-bg-1)] px-3.5 py-3">
        <AiLoreBridgeSection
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
        />
      </div>

      {/* Top bar */}
      <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <Database className="w-4 h-4 text-[var(--tp-accent)]" />
          <span className="text-[14px] font-semibold text-[var(--tp-t-1)]">{t("subjectDb.title")}</span>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Button
            variant="secondary"
            size="sm"
            leadingIcon={<Plus className="w-3.5 h-3.5" />}
            onClick={() => startAdding({ type: "subject" })}
          >
            {t("common.create")}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={importing !== null}
            leadingIcon={<BookOpen className="w-3.5 h-3.5" />}
            title={t("subjectDb.importLoreHint")}
            onClick={() => void pickLoreBook()}
          >
            {t("subjectDb.importLore")}
          </Button>
          <Button
            variant="primary"
            size="sm"
            loading={importing === "scan"}
            disabled={importing !== null || (embedderStatusKnown && !embedderReady)}
            leadingIcon={<RefreshCw className="w-3.5 h-3.5" />}
            title={embedderStatusKnown && !embedderReady ? t("subjectDb.modelMissingShort") : undefined}
            onClick={handleScanImport}
          >
            {importing === "scan" ? t("subjectDb.importing") : t("subjectDb.scanImport")}
          </Button>
        </div>
      </div>

      {/* Knowledge-base embedder status: downloads live in Settings → AI, never in import */}
      {embedderStatusKnown && !embedderReady && (
        <div className="mb-3 px-3 py-2 rounded-[var(--tp-radius-card)] border text-[13px] flex items-center gap-2 flex-wrap"
          style={{ borderColor: "rgba(245,158,11,0.35)", background: "rgba(245,158,11,0.08)" }}>
          {selectedEmbedderActive && selectedEmbedderStatus ? (
            <div className="flex items-center gap-2 flex-1 min-w-[180px]">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400 shrink-0" />
              <span className="text-[var(--tp-t-2)]">
                {t("subjectDb.modelDownloading", {
                  name: selectedEmbedderMeta
                    ? t(`settings.ai.embedder.${selectedEmbedderMeta.key}Name`)
                    : t("subjectDb.modelGeneric"),
                })}
              </span>
              <div className="w-24 h-1.5 rounded-full overflow-hidden shrink-0" style={{ background: "var(--tp-bg-1)" }}>
                <div className="h-full rounded-full" style={{ width: `${embedderPct}%`, background: "var(--tp-accent)" }} />
              </div>
              <span className="text-[13px] text-[var(--tp-t-3)]">{embedderPct}%</span>
            </div>
          ) : (
            <div className="flex items-center gap-2 flex-1 min-w-[200px] text-amber-300">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>
                {selectedEmbedderMeta
                  ? t("subjectDb.modelMissingNamed", {
                      name: t(`settings.ai.embedder.${selectedEmbedderMeta.key}Name`),
                    })
                  : t("subjectDb.modelMissing")}
              </span>
            </div>
          )}
          {onOpenAiSettings && (
            <button onClick={onOpenAiSettings} className="tp-btn shrink-0">
              {t("subjectDb.openAiSettings")}
            </button>
          )}
        </div>
      )}
      {embedderReady && (
        <div className="mb-3 flex items-center justify-between gap-2 text-[13px]" style={{ color: "var(--tp-t-3)" }}>
          <span className="inline-flex items-center gap-1.5 min-w-0">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span className="truncate">
              {selectedEmbedderMeta
                ? t("subjectDb.modelReady", {
                    name: t(`settings.ai.embedder.${selectedEmbedderMeta.key}Name`),
                  })
                : t("subjectDb.modelReadyGeneric")}
            </span>
          </span>
          {onOpenAiSettings && (
            <button
              onClick={onOpenAiSettings}
              className="shrink-0 underline underline-offset-2 hover:text-[var(--tp-t-1)] transition-colors"
            >
              {t("subjectDb.changeModel")}
            </button>
          )}
        </div>
      )}

      {hasOcrWarning && ocr && (
        <div
          role="status"
          className="mb-3 px-3 py-2 rounded-[var(--tp-radius-card)] border text-[13px] flex items-center gap-2 text-amber-300"
          style={{ borderColor: "rgba(245,158,11,0.35)", background: "rgba(245,158,11,0.08)" }}
        >
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>
            {ocr.renderer === "Embedded"
              ? t("subjectDb.ocrEmbedded")
              : t("subjectDb.ocrMissingShort")}
          </span>
        </div>
      )}

      {/* Lore book import form */}
      {lorePreview && loreBookDir && !importing && (
        <div className="mb-3 px-3 py-2.5 rounded-[var(--tp-radius-card)] border space-y-2"
          style={{ borderColor: "var(--tp-b-2)", background: "var(--tp-bg-2)" }}>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-[var(--tp-t-1)] truncate">
                {t("subjectDb.loreTitle")}: {lorePreview.title}
              </div>
              <div className="text-[13px] text-[var(--tp-t-3)]">
                {t("subjectDb.loreMeta", {
                  units: lorePreview.unitCount,
                  pages: lorePreview.pageCount ?? "?",
                })}
              </div>
            </div>
            <button
              type="button"
              onClick={cancelLoreForm}
              aria-label={t("common.cancel")}
              title={t("common.cancel")}
              className="h-6 w-6 inline-flex items-center justify-center rounded-[var(--tp-radius-control)] text-[var(--tp-t-3)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)]"
            >
              <X className="h-3.5 w-3.5" strokeWidth={2} />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label className="text-[13px] text-[var(--tp-t-3)]">
              {t("subjectDb.loreSubject")}
              <input type="text" value={loreSubject} onChange={(e) => setLoreSubject(e.target.value)}
                className="tp-input mt-1 w-full" />
            </label>
            <label className="text-[13px] text-[var(--tp-t-3)]">
              {t("subjectDb.loreGrade")}
              <input type="text" value={loreGrade} onChange={(e) => setLoreGrade(e.target.value)}
                className="tp-input mt-1 w-full" />
            </label>
            <label className="text-[13px] text-[var(--tp-t-3)]">
              {t("subjectDb.loreTopic")}
              <input type="text" value={loreTopic} onChange={(e) => setLoreTopic(e.target.value)}
                className="tp-input mt-1 w-full" />
            </label>
            <label className="text-[13px] text-[var(--tp-t-3)]">
              {t("subjectDb.loreFilename")}
              <input type="text" value={loreFilename} onChange={(e) => setLoreFilename(e.target.value)}
                className="tp-input mt-1 w-full" />
            </label>
          </div>
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[13px] text-[var(--tp-t-4)]">{t("subjectDb.loreNote")}</span>
            <button onClick={() => void handleImportLore()} disabled={!loreFormValid}
              className="tp-action-btn px-2.5 py-1.5 rounded-md text-[13px] font-medium whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed">
              {t("subjectDb.loreImportButton")}
            </button>
          </div>
        </div>
      )}

      {/* Inline add form for new subject */}
      {adding?.type === "subject" && (
        <div className="mb-3 px-3 py-2 rounded-[var(--tp-radius-card)] border border-[var(--tp-b-2)] bg-[var(--tp-bg-2)] flex items-center gap-2">
          <Folder className="w-4 h-4 shrink-0 text-[var(--tp-accent)]" />
          <input type="text" value={inputValue} onChange={(e) => setInputValue(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") void confirmAdd(); if (e.key === "Escape") cancelAdding(); }}
            placeholder={t("subjectDb.newSubjectPlaceholder")}
            className="flex-1 min-w-0 bg-transparent text-[13px] text-[var(--tp-t-1)] outline-none border-b border-transparent focus:border-[var(--tp-accent)]" autoFocus />
          <button onClick={confirmAdd} disabled={!inputValue.trim()}
            className="tp-action-btn px-2 py-0.5 rounded-[6px] text-[13px] font-medium disabled:opacity-40">{t("common.ok")}</button>
          <button
            type="button"
            onClick={cancelAdding}
            aria-label={t("common.cancel")}
            title={t("common.cancel")}
            className="h-6 w-6 inline-flex items-center justify-center rounded-[var(--tp-radius-control)] text-[var(--tp-t-3)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)]"
          >
            <X className="h-3.5 w-3.5" strokeWidth={2} />
          </button>
        </div>
      )}

      {/* Progress bar */}
      {importing !== null && (
        <div className="mb-3 px-3 py-2 rounded-[var(--tp-radius-card)] bg-[var(--tp-bg-2)] text-[13px] space-y-1">
          <div className="flex items-center gap-2">
            <Loader2 className="w-3 h-3 animate-spin text-[var(--tp-accent)]" />
            <span className="text-[var(--tp-t-3)]">
              {importing === "lore" ? t("subjectDb.importingLore") : t("subjectDb.importing")}
            </span>
            <div className="flex-1" />
            <button
              onClick={() => void handleCancelImport()}
              className="px-2 py-0.5 rounded border border-[var(--tp-b-2)] text-[13px] text-[var(--tp-t-2)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)]"
            >
              {t("common.cancel")}
            </button>
          </div>
          {progressMsg && <p className="text-[13px] text-[var(--tp-t-3)] pl-5 truncate">{progressMsg}</p>}
          <div className="w-full h-1.5 rounded-full bg-gray-700 overflow-hidden">
            <div className="h-full bg-[var(--tp-accent)] rounded-full animate-pulse" style={{ width: "80%" }} />
          </div>
        </div>
      )}

      {/* Result/Error */}
      {reviewed && <p role="status" className="mb-2 text-[13px] text-emerald-400">{t("subjectDb.reviewed", { name: reviewed })}</p>}
      {importResult && (
        <div className="mb-3 px-3 py-2 rounded-[var(--tp-radius-card)] bg-[var(--tp-bg-2)] text-[13px]">
          {importResult.cancelled ? (
            <p className="text-amber-400 flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              {t("subjectDb.result.cancelled", { chunks: importResult.total_chunks, files: importResult.processed_files })}
            </p>
          ) : (
            <p className={`${needsReview || incomplete.length || importResult.errors.length ? "text-amber-400" : "text-green-400"} flex items-center gap-1.5`}>
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              {t("subjectDb.result.imported", { chunks: importResult.total_chunks, files: importResult.processed_files })}
            </p>
          )}
          {incomplete.length > 0 && (
            <p className="text-amber-400" role="status">{t("subjectDb.incompleteOcr", { count: incomplete.length })}</p>
          )}
          {!!importResult.coverage?.length && (
            <details open={needsReview || incomplete.length > 0} className="mt-1">
              <summary className="cursor-pointer">{t("subjectDb.coverage")}</summary>
              <div className="max-h-32 overflow-y-auto">
                {importResult.coverage.map(([path, { review_pages: pages, ...report }]) => (
                  <p key={path} className={report.ocr_failed_pages || pages?.length ? "text-amber-400" : ""}>
                    {path}: {t("subjectDb.pageCounts", report)}
                    {!!pages?.length && <span className="block">{t("subjectDb.reviewPages", { pages: pages.join(", ") })}</span>}
                  </p>
                ))}
              </div>
            </details>
          )}
          {importResult.errors.length > 0 && (
            <div className="mt-1 max-h-20 overflow-y-auto">
              {importResult.errors.map((err, i) => (
                <p key={i} className="text-red-400 flex items-center gap-1.5"><AlertCircle className="w-3 h-3 shrink-0" />{err}</p>
              ))}
            </div>
          )}
        </div>
      )}
      {error && (
        <div className="mb-3 px-3 py-2 rounded-[var(--tp-radius-card)] bg-red-900/30 text-[13px] text-red-400 flex items-center gap-1.5">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />{error}
        </div>
      )}

      {/* Empty state */}
      {subjectDatabases.length === 0 && importing === null && (
        <div className="flex flex-col items-center justify-center rounded-[var(--tp-radius-card)] border border-dashed border-[var(--tp-b-2)] bg-[var(--tp-bg-1)] px-6 py-8 text-[13px] text-[var(--tp-t-3)]">
          <Database className="w-5 h-5 mb-2 opacity-50" />
          <p className="text-center max-w-sm leading-relaxed">{t("subjectDb.folderHint")}</p>
        </div>
      )}

      {/* ── Tree ── */}
      <div className="space-y-2">
        {subjectDatabases.map((subject) => (
          <div key={subject.subject} className="rounded-[var(--tp-radius-card)] border border-[var(--tp-b-2)] bg-[var(--tp-bg-2)] overflow-hidden">
            {/* Subject row */}
            <div className="flex items-center justify-between px-3 py-2.5 bg-[var(--tp-bg-1)] gap-2">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <button onClick={() => toggleSubject(subject.subject)}
                  title={t("subjectDb.toggleFolder")}
                  className="h-6 w-6 shrink-0 inline-flex items-center justify-center rounded-md text-[var(--tp-t-3)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)] transition-colors">
                  {expandedSubjects[subject.subject]
                    ? <ChevronDown className="w-4 h-4" />
                    : <ChevronRight className="w-4 h-4" />}
                </button>
                <Folder className="w-4 h-4 shrink-0 text-[var(--tp-accent)]" />
                <span className="text-[14px] font-medium text-[var(--tp-t-1)] truncate">{subject.subject}</span>
                <span className="text-[13px] text-[var(--tp-t-3)]">
                  {t("subjectDb.chunkCount", {
                    count:
                      subject.files.reduce((a, f) => a + f.chunk_count, 0) +
                      subject.grades.reduce(
                        (s, g) =>
                          s +
                          g.files.reduce((a, f) => a + f.chunk_count, 0) +
                          g.topics.reduce((a, t) => a + t.chunk_count, 0),
                        0,
                      ),
                  })}
                </span>
              </div>
              <div className="flex items-center gap-0.5 shrink-0">
                <button onClick={() => startAdding({ type: "grade", subject: subject.subject })}
                  className="h-7 w-7 inline-flex items-center justify-center rounded-md text-[var(--tp-t-3)] hover:text-[var(--tp-accent)] hover:bg-[var(--tp-bg-4)] transition-colors"
                  title={t("subjectDb.addSubfolder")}>
                  <FolderPlus className="w-3.5 h-3.5" />
                </button>
                <button onClick={() => handleAddPdfsToSubject(subject.subject)}
                  className="h-7 w-7 inline-flex items-center justify-center rounded-md text-[var(--tp-t-3)] hover:text-[var(--tp-accent)] hover:bg-[var(--tp-bg-4)] transition-colors"
                  title={t("subjectDb.addPdfs")}>
                  <Upload className="w-3.5 h-3.5" />
                </button>
                <button onClick={() => handleDeleteSubject(subject.subject)}
                  className="h-7 w-7 inline-flex items-center justify-center rounded-md text-[var(--tp-t-3)] hover:text-red-400 hover:bg-red-900/20 transition-colors"
                  title={t("common.delete")}>
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Files directly in subject */}
            {expandedSubjects[subject.subject] && subject.files.length > 0 && (
              <div>
                {subject.files.map((f) => renderFileRow(f, `sf-${f.name}`, subject.subject))}
              </div>
            )}

            {/* Grades */}
            {expandedSubjects[subject.subject] && (
              <div className="pl-3 py-1">
                {adding?.type === "grade" && adding.subject === subject.subject && (
                  <div className="flex items-center gap-2 mx-3 mb-1 px-2 py-1.5 rounded-md bg-[var(--tp-bg-1)] border border-[var(--tp-b-2)]">
                    <Folder className="w-3.5 h-3.5 shrink-0 text-[var(--tp-accent)]" />
                    <input type="text" value={inputValue} onChange={(e) => setInputValue(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") void confirmAdd(); if (e.key === "Escape") cancelAdding(); }}
                      placeholder={t("subjectDb.newGradePlaceholder")}
                      className="flex-1 min-w-0 bg-transparent text-[13px] text-[var(--tp-t-1)] outline-none border-b border-transparent focus:border-[var(--tp-accent)]" autoFocus />
                    <button onClick={confirmAdd} disabled={!inputValue.trim()}
                      className="tp-action-btn px-2 py-0.5 rounded-[6px] text-[13px] font-medium disabled:opacity-40">{t("common.ok")}</button>
                    <button
                      type="button"
                      onClick={cancelAdding}
                      aria-label={t("common.cancel")}
                      title={t("common.cancel")}
                      className="h-6 w-6 inline-flex items-center justify-center rounded-[var(--tp-radius-control)] text-[var(--tp-t-3)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)]"
                    >
                      <X className="h-3.5 w-3.5" strokeWidth={2} />
                    </button>
                  </div>
                )}

                {subject.grades.map((grade) => {
                  const gradeKey = `${subject.subject}::${grade.name}`;
                  return (
                    <div key={grade.name}>
                      {/* Grade row */}
                      <div className="flex items-center justify-between px-3 py-2.5 gap-2">
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <button onClick={() => toggleGrade(gradeKey)}
                            title={t("subjectDb.toggleFolder")}
                            className="h-6 w-6 shrink-0 inline-flex items-center justify-center rounded-md text-[var(--tp-t-3)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)] transition-colors">
                            {expandedGrades[gradeKey]
                              ? <ChevronDown className="w-3.5 h-3.5" />
                              : <ChevronRight className="w-3.5 h-3.5" />}
                          </button>
                          <Folder className="w-3.5 h-3.5 shrink-0 text-[var(--tp-t-3)]" />
                          <span className="text-[13px] font-medium text-[var(--tp-t-1)] truncate">{grade.name}</span>
                          <span className="text-[13px] text-[var(--tp-t-3)]">
                            {t("subjectDb.chunkCount", {
                              count:
                                grade.files.reduce((a, f) => a + f.chunk_count, 0) +
                                grade.topics.reduce((s, t) => s + t.chunk_count, 0),
                            })}
                          </span>
                        </div>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button onClick={() => startAdding({ type: "topic", subject: subject.subject, grade: grade.name })}
                            className="h-7 w-7 inline-flex items-center justify-center rounded-md text-[var(--tp-t-3)] hover:text-[var(--tp-accent)] hover:bg-[var(--tp-bg-4)] transition-colors"
                            title={t("subjectDb.addSubfolder")}>
                            <FolderPlus className="w-3.5 h-3.5" />
                          </button>
                          <button onClick={() => handleAddPdfsToGrade(subject.subject, grade.name)}
                            className="h-7 w-7 inline-flex items-center justify-center rounded-md text-[var(--tp-t-3)] hover:text-[var(--tp-accent)] hover:bg-[var(--tp-bg-4)] transition-colors"
                            title={t("subjectDb.addPdfs")}>
                            <Upload className="w-3.5 h-3.5" />
                          </button>
                          <button onClick={() => handleDeleteGrade(subject.subject, grade.name)}
                            className="h-7 w-7 inline-flex items-center justify-center rounded-md text-[var(--tp-t-3)] hover:text-red-400 hover:bg-red-900/20 transition-colors"
                            title={t("common.delete")}>
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Files directly in grade */}
                      {expandedGrades[gradeKey] && grade.files.length > 0 && (
                        <div>
                          {grade.files.map((f) => renderFileRow(f, `gf-${f.name}`, subject.subject, grade.name))}
                        </div>
                      )}

                      {/* Topics */}
                      {expandedGrades[gradeKey] && (
                        <div className="pl-6 py-0.5 space-y-0.5">
                          {adding?.type === "topic" && adding.subject === subject.subject && adding.grade === grade.name && (
                            <div className="flex items-center gap-2 mx-2 mb-0.5 px-2 py-1 rounded-md bg-[var(--tp-bg-1)] border border-[var(--tp-b-2)]">
                              <Folder className="w-3.5 h-3.5 shrink-0 text-[var(--tp-accent)]" />
                              <input type="text" value={inputValue} onChange={(e) => setInputValue(e.target.value)}
                                onKeyDown={(e) => { if (e.key === "Enter") void confirmAdd(); if (e.key === "Escape") cancelAdding(); }}
                                placeholder={t("subjectDb.newTopicPlaceholder")}
                                className="flex-1 min-w-0 bg-transparent text-[13px] text-[var(--tp-t-1)] outline-none border-b border-transparent focus:border-[var(--tp-accent)]" autoFocus />
                              <button onClick={confirmAdd} disabled={!inputValue.trim()}
                                className="tp-action-btn px-2 py-0.5 rounded-[6px] text-[13px] font-medium disabled:opacity-40">{t("common.ok")}</button>
                              <button
                                type="button"
                                onClick={cancelAdding}
                                aria-label={t("common.cancel")}
                                title={t("common.cancel")}
                                className="h-6 w-6 inline-flex items-center justify-center rounded-[var(--tp-radius-control)] text-[var(--tp-t-3)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)]"
                              >
                                <X className="h-3.5 w-3.5" strokeWidth={2} />
                              </button>
                            </div>
                          )}

                          {grade.topics.map((topic) => {
                            const topicKey = `${subject.subject}::${grade.name}::${topic.name}`;
                            const hasFiles = topic.files.length > 0;
                            return (
                            <div key={topic.name}>
                              {/* Topic row */}
                              <div className="flex items-center justify-between px-3 py-2.5 gap-2">
                                <div className="flex items-center gap-2 min-w-0 flex-1">
                                  {hasFiles ? (
                                    <button
                                      onClick={() => toggleTopic(topicKey)}
                                      title={t("subjectDb.toggleFolder")}
                                      className="h-6 w-6 shrink-0 inline-flex items-center justify-center rounded-md text-[var(--tp-t-3)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)] transition-colors"
                                    >
                                      {expandedTopics[topicKey]
                                        ? <ChevronDown className="w-3.5 h-3.5" />
                                        : <ChevronRight className="w-3.5 h-3.5" />}
                                    </button>
                                  ) : (
                                    <span className="h-6 w-6 shrink-0" />
                                  )}
                                  <Folder className="w-3.5 h-3.5 shrink-0 text-[var(--tp-t-3)]" />
                                  <span className="text-[13px] font-medium text-[var(--tp-t-1)] truncate">{topic.name}</span>
                                  <span className="text-[13px] text-[var(--tp-t-3)]">
                                    {topic.chunk_count > 0
                                      ? t("subjectDb.chunkCount", { count: topic.chunk_count })
                                      : t("subjectDb.notEmbedded")}
                                  </span>
                                  {topic.pending_pdfs > 0 && (
                                    <span
                                      className="inline-flex h-[22px] items-center gap-1.5 rounded-full border px-[9px] text-[13px] font-medium text-[#fbbf24]"
                                      style={{
                                        background: "rgba(251,191,36,0.10)",
                                        borderColor: "rgba(251,191,36,0.30)",
                                      }}
                                    >
                                      <span className="h-1.5 w-1.5 rounded-full bg-[#fbbf24]" aria-hidden="true" />
                                      {topic.pending_pdfs}
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-0.5 shrink-0">
                                  <span className="h-7 w-7 shrink-0" />
                                  <button onClick={() => handleAddPdfsToTopic(subject.subject, grade.name, topic.name)}
                                    className="h-7 w-7 inline-flex items-center justify-center rounded-md text-[var(--tp-t-3)] hover:text-[var(--tp-accent)] hover:bg-[var(--tp-bg-4)] transition-colors"
                                    title={t("subjectDb.addPdfs")}>
                                    <Upload className="w-3.5 h-3.5" />
                                  </button>
                                  <button onClick={() => handleDeleteTopic(subject.subject, grade.name, topic.name)}
                                    className="h-7 w-7 inline-flex items-center justify-center rounded-md text-[var(--tp-t-3)] hover:text-red-400 hover:bg-red-900/20 transition-colors"
                                    title={t("common.delete")}>
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                              {/* Files inside this topic */}
                              {hasFiles && expandedTopics[topicKey] && (
                                <div className="pl-8">
                                  {topic.files.map((f) => renderFileRow(f, `tf-${f.name}`, subject.subject, grade.name, topic.name))}
                                </div>
                              )}
                            </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Scan options — collapsed by default so databases stay front and center */}
      <div className="mt-5 rounded-[var(--tp-radius-card)] border border-[var(--tp-b-2)] bg-[var(--tp-bg-2)]">
        <button
          type="button"
          onClick={() => setScanOptionsOpen((prev) => !prev)}
          aria-expanded={scanOptionsOpen}
          aria-controls="tp-scan-options-panel"
          className={[
            "flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--tp-bg-3)]",
            scanOptionsOpen ? "rounded-t-[var(--tp-radius-card)]" : "rounded-[var(--tp-radius-card)]",
          ].join(" ")}
        >
          <span className="inline-flex items-center gap-2 text-[13px] font-medium text-[var(--tp-t-2)]">
            <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--tp-t-3)]" />
            <span>{t("subjectDb.scanOptions")}</span>
          </span>
          <span className="inline-flex items-center gap-2 min-w-0">
            {recheckPdfs && (
              <span
                className="shrink-0 inline-flex h-[22px] items-center gap-1.5 rounded-full border px-[9px] text-[13px] font-medium text-[#fbbf24]"
                style={{
                  background: "rgba(251,191,36,0.10)",
                  borderColor: "rgba(251,191,36,0.30)",
                }}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-[#fbbf24]" aria-hidden="true" />
                {t("subjectDb.recheckPdfsBadge")}
              </span>
            )}
            {selectedOcrLabel && (
              <span className="truncate text-[13px] text-[var(--tp-t-3)]">
                {selectedOcrLabel}
              </span>
            )}
            <ChevronDown
              className={`w-3.5 h-3.5 shrink-0 text-[var(--tp-t-3)] transition-transform duration-150 ${scanOptionsOpen ? "rotate-180" : ""}`}
              aria-hidden="true"
            />
          </span>
        </button>

        {scanOptionsOpen && (
          <div
            id="tp-scan-options-panel"
            className="border-t border-[var(--tp-b-1)] px-3.5 py-1"
          >
            <OcrEngineSelect
              status={ocr}
              value={ocrMode}
              onChange={setOcrChoice}
              disabled={!!importing}
              layout="row"
              placement="top"
            />
            <ToggleRow
              label={t("subjectDb.recheckPdfsLabel")}
              desc={t("subjectDb.recheckPdfsDesc")}
              value={recheckPdfs}
              disabled={importing !== null}
              onChange={setRecheckPdfs}
            />
          </div>
        )}
      </div>
    </div>
  );
}
