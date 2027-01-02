import { useCallback, useEffect, useRef, useState } from "react";
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { ask } from "@tauri-apps/plugin-dialog";
import { Loader2, Sparkles } from "lucide-react";
import Select from "../Select";
import type { Editor } from "@tiptap/react";
import { useTranslation } from "../../i18n/useTranslation";
import {
  SubjectDbPicker,
  type KnowledgeSource,
  type LoreScope,
} from "./SubjectDbPicker";
import {
  loreHitsToScoredChunks,
  searchLoreBridge,
  type LoreBridgeBook,
  type LoreBridgeStatus,
} from "./loreBridge";
import { useAppStore, type SubjectDbInfo } from "../../store";
import type { MethodBankItem } from "../../utils/methodBank";
import { resolveDraftTitle } from "../../utils/draftTitle";
import { Dialog } from "../ui/Dialog";

interface Props {
  open: boolean;
  onClose: () => void;
  editor: Editor | null;
  defaultTopic: string;
  defaultGrade: string;
  /** Receives the title to apply to an empty lesson topic on insert. */
  onInsertTitle?: (title: string) => void;
  aiEnabled: boolean;
  vaultPath: string | null;
  activeDb: string | null;
  activeGrade: string | null;
  activeTopic: string | null;
  activeFile: string | null;
  subjectDatabases: SubjectDbInfo[];
  methodBankItems: MethodBankItem[];
  /** Chat model selection; keeps drafts on the same model as chat. */
  modelId: string | null;
  numCtx: number | null;
  /** Optional Live Lore Bridge props (mirrors AiChatPanel). */
  loreEnabled?: boolean;
  loreVaultDir?: string | null;
  loreBinaryPath?: string | null;
  loreHybrid?: boolean;
  loreIncludeSolutions?: boolean;
  activeSource?: KnowledgeSource;
  loreBooks?: LoreBridgeBook[];
  loreStatus?: LoreBridgeStatus | null;
  activeLoreBook?: string | null;
  activeLoreSubject?: string | null;
  activeLoreKind?: string | null;
  autoScopeLabel?: string | null;
}

export interface DraftPhase {
  time: string;
  phase: string;
  teachingArrangement: string;
  socialForm: string;
  media: string;
}

interface DraftResult {
  title: string;
  objectives: string[];
  phases: DraftPhase[];
}

const DRAFT_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    objectives: { type: "array", items: { type: "string" } },
    phases: {
      type: "array",
      items: {
        type: "object",
        properties: {
          time: { type: "string" },
          phase: { type: "string" },
          teachingArrangement: { type: "string" },
          socialForm: { type: "string" },
          media: { type: "string" },
        },
        required: ["time", "phase", "teachingArrangement", "socialForm", "media"],
        additionalProperties: false,
      },
    },
  },
  required: ["title", "objectives", "phases"],
  additionalProperties: false,
};

/** Opt-in AI lesson draft: form -> grammar-enforced JSON -> native Tiptap table. */
export function DraftGeneratorDialog({
  open,
  onClose,
  editor,
  defaultTopic,
  defaultGrade,
  onInsertTitle,
  aiEnabled,
  vaultPath,
  activeDb: defaultDb,
  activeGrade: defaultGradeProp,
  activeTopic: defaultTopicProp,
  activeFile: defaultFileProp,
  subjectDatabases,
  methodBankItems,
  modelId,
  numCtx,
  loreEnabled = false,
  loreVaultDir = null,
  loreBinaryPath = null,
  loreHybrid = false,
  loreIncludeSolutions = true,
  activeSource = "local",
  loreBooks = [],
  loreStatus = null,
  activeLoreBook = null,
  activeLoreSubject = null,
  activeLoreKind = null,
  autoScopeLabel = null,
}: Props) {
  const { t } = useTranslation();
  const aiRagRerankEnabled = useAppStore((s) => s.aiRagRerankEnabled);
  const [topic, setTopic] = useState(defaultTopic);
  const [grade, setGrade] = useState(defaultGrade);
  const [duration, setDuration] = useState(45);
  const [focus, setFocus] = useState("");
  const [source, setSource] = useState<KnowledgeSource>(activeSource);
  const [db, setDb] = useState<string | null>(defaultDb);
  const [dbGrade, setDbGrade] = useState<string | null>(defaultGradeProp);
  const [dbTopic, setDbTopic] = useState<string | null>(defaultTopicProp);
  const [dbFile, setDbFile] = useState<string | null>(defaultFileProp);
  const [loreScope, setLoreScope] = useState<LoreScope>({
    book: activeLoreBook,
    subject: activeLoreSubject,
    kind: activeLoreKind,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DraftResult | null>(null);
  const generationRef = useRef(0);
  const activeRequestIdRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  const invalidateGeneration = useCallback(() => {
    generationRef.current += 1;
    const requestId = activeRequestIdRef.current;
    activeRequestIdRef.current = null;
    if (requestId) {
      void tauriInvoke("ai_chat_cancel", { requestId }).catch((cancelError) => {
        console.warn("Draft cancel failed:", cancelError);
      });
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      invalidateGeneration();
    };
  }, [invalidateGeneration]);

  // Re-seed the draft form whenever the dialog opens so it mirrors the
  // lesson's current topic/grade and the active knowledge-base scope instead
  // of values left over from an earlier opening. Closing cancels any in-flight
  // generation so reopening on another topic can never apply a stale draft.
  useEffect(() => {
    if (!open) {
      invalidateGeneration();
      setBusy(false);
      return;
    }
    setTopic(defaultTopic);
    setGrade(defaultGrade);
    setSource(activeSource);
    setDb(defaultDb);
    setDbGrade(defaultGradeProp);
    setDbTopic(defaultTopicProp);
    setDbFile(defaultFileProp);
    setLoreScope({
      book: activeLoreBook,
      subject: activeLoreSubject,
      kind: activeLoreKind,
    });
  }, [
    open,
    defaultTopic,
    defaultGrade,
    activeSource,
    defaultDb,
    defaultGradeProp,
    defaultTopicProp,
    defaultFileProp,
    activeLoreBook,
    activeLoreSubject,
    activeLoreKind,
    invalidateGeneration,
  ]);

  if (!open) return null;

  const cancelGeneration = () => {
    invalidateGeneration();
    setBusy(false);
    setError(null);
  };

  const generate = async () => {
    if (!aiEnabled) {
      setError(t("editor.aiMenu.enableLocalAiFirst"));
      return;
    }
    if (!topic.trim()) return;
    const generation = ++generationRef.current;
    const requestId = `draft-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    activeRequestIdRef.current = requestId;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const systemPrompt = t("editor.aiDraft.systemPrompt", { duration: String(duration) });
      let methodBankBlock = "";
      if (methodBankItems.length > 0) {
        const short = methodBankItems
          .map((m) => {
            const kind = m.type === "phase" ? "Phase" : m.type === "socialForm" ? "Sozialform" : "Methode";
            const dur = m.duration ? ` (${m.duration})` : "";
            return `- ${kind}: ${m.title}${dur}`;
          })
          .join("\n")
          .slice(0, 6000);
        methodBankBlock = `\n\n${t("editor.aiDraft.methodBankBlock")}\n${short}`;
      }
      let knowledgeBlock = "";
      const effectiveLoreVault = loreVaultDir || loreStatus?.vaultPath || null;
      if (source === "lore" && loreEnabled && loreStatus?.available && loreStatus?.vaultValid && effectiveLoreVault) {
        const query = `${topic.trim()} ${focus.trim()}`.trim();
        const scopeLabel = loreScope.book || autoScopeLabel || "Lore Live";
        try {
          const searchResult = await searchLoreBridge({
            query,
            vaultDir: effectiveLoreVault,
            loreBin: loreBinaryPath,
            limit: 6,
            hybrid: loreHybrid,
            includeSolutions: loreIncludeSolutions,
            book: loreScope.book,
            subject: loreScope.subject,
            kind: loreScope.kind,
          });
          if (generation !== generationRef.current || !mountedRef.current) return;
          const chunks = loreHitsToScoredChunks(searchResult.results);
          if (chunks.length > 0) {
            const parts = chunks.map(
              (c) =>
                `[${c.source}${c.page != null ? `, ${t("editor.chat.citationPage")} ${c.page}` : ""}]\n${c.text}`,
            );
            knowledgeBlock =
              `\n\n${t("editor.aiDraft.knowledgeBlock", { name: scopeLabel })}\n${parts.join("\n\n---\n\n")}`;
          }
        } catch (e) {
          console.error("draft lore query failed:", e);
          if (generation !== generationRef.current || !mountedRef.current) return;
          const retry = await ask(
            t("editor.aiDraft.knowledgeSearchFailed", {
              scope: scopeLabel,
              error: String(e),
            }),
            {
              title: t("editor.aiDraft.knowledgeSearchFailedTitle"),
              kind: "warning",
              okLabel: t("editor.aiDraft.retryKnowledgeSearch"),
              cancelLabel: t("editor.aiDraft.continueWithoutSources"),
            },
          );
          if (generation !== generationRef.current || !mountedRef.current) return;
          if (retry) {
            setBusy(false);
            activeRequestIdRef.current = null;
            void generate();
            return;
          }
        }
      } else if (source !== "off" && db && vaultPath) {
        interface ScoredChunkDto {
          text: string;
          source: string;
          page: number | null;
        }
        const scopeLabel = [db, dbGrade, dbTopic, dbFile]
          .filter(Boolean)
          .join(" > ");
        let chunks: ScoredChunkDto[] | null = null;
        for (;;) {
          try {
            chunks = await tauriInvoke<ScoredChunkDto[]>("subject_db_query", {
              vaultPath,
              subject: db,
              grade: dbGrade ?? null,
              topic: dbTopic ?? null,
              file: dbFile ?? null,
              query: `${topic.trim()} ${focus.trim()}`.trim(),
              topK: 6,
              rerank: aiRagRerankEnabled,
            });
            break;
          } catch (e) {
            console.error("draft knowledge query failed:", e);
            const retry = await ask(
              t("editor.aiDraft.knowledgeSearchFailed", {
                scope: scopeLabel,
                error: String(e),
              }),
              {
                title: t("editor.aiDraft.knowledgeSearchFailedTitle"),
                kind: "warning",
                okLabel: t("editor.aiDraft.retryKnowledgeSearch"),
                cancelLabel: t("editor.aiDraft.continueWithoutSources"),
              },
            );
            if (generation !== generationRef.current || !mountedRef.current) return;
            if (!retry) {
              chunks = null;
              break;
            }
          }
        }
        if (chunks && chunks.length > 0) {
          const parts = chunks.map(
            (c) =>
              `[${c.source}${c.page != null ? `, ${t("editor.chat.citationPage")} ${c.page}` : ""}]\n${c.text}`,
          );
          knowledgeBlock =
            `\n\n${t("editor.aiDraft.knowledgeBlock", { name: db })}\n${parts.join("\n\n---\n\n")}`;
        }
      }
      if (generation !== generationRef.current || !mountedRef.current) return;
      const userPrompt =
        t("editor.aiDraft.userPrompt", {
          topic: topic.trim(),
          grade: grade.trim() || t("editor.aiDraft.gradeFallback"),
          duration: String(duration),
          focus: focus.trim() || t("editor.aiDraft.focusFallback"),
        }) + methodBankBlock + knowledgeBlock;
      const value = await tauriInvoke<DraftResult>("ai_structured", {
        requestId,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        schema: DRAFT_SCHEMA,
        temperature: 0.7,
        maxTokens: 4096,
        modelId: modelId ?? null,
        numCtx,
      });
      if (generation !== generationRef.current || !mountedRef.current) return;
      activeRequestIdRef.current = null;
      const phases = Array.isArray(value.phases)
        ? value.phases
            .map((p: Partial<DraftPhase>) => ({
              time: String(p.time ?? ""),
              phase: String(p.phase ?? ""),
              teachingArrangement: String(p.teachingArrangement ?? ""),
              socialForm: String(p.socialForm ?? ""),
              media: String(p.media ?? ""),
            }))
            .filter((p: DraftPhase) => p.phase && p.teachingArrangement)
            .slice(0, 12)
        : [];
      if (!phases.length) {
        throw new Error(t("editor.chat.noResponse"));
      }
      setResult({
        title: String(value.title ?? topic.trim()),
        objectives: Array.isArray(value.objectives)
          ? value.objectives.map(String).filter((o: string) => o.trim()).slice(0, 6)
          : [],
        phases,
      });
    } catch (e) {
      if (generation !== generationRef.current || !mountedRef.current) return;
      if (e instanceof Error && e.message === "cancelled") {
        setError(null);
        return;
      }
      setError(t("editor.aiDraft.failed", { error: String(e) }));
    } finally {
      if (generation === generationRef.current && mountedRef.current) {
        activeRequestIdRef.current = null;
        setBusy(false);
      }
    }
  };

  const insert = () => {
    if (!editor || !result) return;
    const colWidths = [80, 120, 350, 140, 150];
    const cell = (width: number, text: string) => ({
      type: "tableCell",
      attrs: { colwidth: [width] },
      content: [{ type: "paragraph", content: text ? [{ type: "text", text }] : [] }],
    });
    editor
      .chain()
      .focus()
      .insertContent({
        type: "table",
        content: [
          {
            type: "tableRow",
            content: [
              { type: "tableHeader", attrs: { colwidth: [colWidths[0]] }, content: [{ type: "paragraph", content: [{ type: "text", text: t("editor.table.time") }] }] },
              { type: "tableHeader", attrs: { colwidth: [colWidths[1]] }, content: [{ type: "paragraph", content: [{ type: "text", text: t("editor.table.phase") }] }] },
              { type: "tableHeader", attrs: { colwidth: [colWidths[2]] }, content: [{ type: "paragraph", content: [{ type: "text", text: t("editor.table.lta") }] }] },
              { type: "tableHeader", attrs: { colwidth: [colWidths[3]] }, content: [{ type: "paragraph", content: [{ type: "text", text: t("editor.table.socialForm") }] }] },
              { type: "tableHeader", attrs: { colwidth: [colWidths[4]] }, content: [{ type: "paragraph", content: [{ type: "text", text: t("editor.table.media") }] }] },
            ],
          },
          ...result.phases.map((p) => ({
            type: "tableRow",
            content: [
              cell(colWidths[0], p.time),
              cell(colWidths[1], p.phase),
              cell(colWidths[2], p.teachingArrangement),
              cell(colWidths[3], p.socialForm),
              cell(colWidths[4], p.media),
            ],
          })),
        ],
      })
      .run();
    if (result.objectives.length > 0) {
      editor
        .chain()
        .focus()
        .insertContent({
          type: "bulletList",
          content: result.objectives.map((o) => ({
            type: "listItem",
            content: [{ type: "paragraph", content: [{ type: "text", text: o }] }],
          })),
        })
        .run();
    }
    const insertedTitle = resolveDraftTitle(topic, defaultTopic, result.title);
    if (insertedTitle) {
      onInsertTitle?.(insertedTitle);
    }
    onClose();
  };

  const inputStyle = {
    backgroundColor: "var(--tp-bg-2)",
    color: "var(--tp-t-1)",
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t("editor.aiDraft.title")}
      headerIcon={<Sparkles className="w-4 h-4 text-[var(--tp-accent)]" />}
      width={720}
      closeLabel={t("common.close")}
      footer={
        <>
          <button
            type="button"
            className="tp-btn"
            onClick={busy ? cancelGeneration : onClose}
          >
            {t("common.cancel")}
          </button>
          <button
            type="button"
            className={`tp-btn inline-flex items-center justify-center gap-2 ${result ? "" : "tp-btn-primary"}`}
            disabled={busy || !topic.trim()}
            onClick={() => void generate()}
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            {busy ? t("editor.aiDraft.generating") : result ? t("editor.aiDraft.regenerate") : t("editor.aiDraft.generate")}
          </button>
          {result && (
            <button
              type="button"
              className="tp-btn tp-btn-primary inline-flex items-center justify-center gap-2"
              onClick={insert}
            >
              {t("editor.aiDraft.insert")}
            </button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <label className="text-[13px] font-medium" style={{ color: "var(--tp-t-4)" }}>
          {t("editor.aiDraft.topic")}
          <input
            data-autofocus
            className="tp-input mt-1"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder={t("editor.aiDraft.topicPlaceholder")}
            style={inputStyle}
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-[13px] font-medium" style={{ color: "var(--tp-t-4)" }}>
            {t("editor.aiDraft.grade")}
            <input
              className="tp-input mt-1"
              value={grade}
              onChange={(e) => setGrade(e.target.value)}
              placeholder={t("editor.aiDraft.gradePlaceholder")}
              style={inputStyle}
            />
          </label>
          <label className="text-[13px] font-medium" style={{ color: "var(--tp-t-4)" }}>
            {t("editor.aiDraft.duration")}
            <div className="mt-1">
              <Select
                value={String(duration)}
                onChange={(val) => setDuration(Number(val))}
                aria-label={t("editor.aiDraft.duration")}
              >
                <option value="45">45 min</option>
                <option value="60">60 min</option>
                <option value="90">90 min</option>
                <option value="135">135 min</option>
              </Select>
            </div>
          </label>
        </div>
        <label className="text-[13px] font-medium" style={{ color: "var(--tp-t-4)" }}>
          {t("editor.aiDraft.focus")}
          <textarea
            className="tp-input mt-1 min-h-[64px] resize-none"
            value={focus}
            onChange={(e) => setFocus(e.target.value)}
            placeholder={t("editor.aiDraft.focusPlaceholder")}
            style={inputStyle}
          />
        </label>
        <div>
          <span className="text-[13px] font-medium" style={{ color: "var(--tp-t-4)" }}>
            {t("editor.aiDraft.kbLabel")}
          </span>
          {subjectDatabases.length > 0 || loreEnabled ? (
            <div className="mt-1">
              <SubjectDbPicker
                variant="inline"
                databases={subjectDatabases}
                value={{ subject: db, grade: dbGrade, topic: dbTopic, file: dbFile }}
                onChange={(scope) => {
                  setDb(scope.subject);
                  setDbGrade(scope.grade);
                  setDbTopic(scope.topic);
                  setDbFile(scope.file);
                }}
                loreEnabled={loreEnabled}
                loreConfigured={loreEnabled}
                source={source}
                onSourceChange={setSource}
                loreBooks={loreBooks}
                loreStatus={loreStatus}
                loreValue={loreScope}
                onLoreChange={setLoreScope}
                autoScopeLabel={autoScopeLabel}
              />
            </div>
          ) : (
            <div className="mt-1 text-[13px]" style={{ color: "var(--tp-t-3)" }}>
              {t("editor.aiDraft.noKb")}
            </div>
          )}
        </div>

        {error && (
          <div className="rounded-md px-3 py-2 text-[13px]" style={{ background: "var(--tp-bg-2)", border: "1px solid var(--tp-b-2)", color: "#f87171" }}>
            {error}
          </div>
        )}

        {result && (
          <div className="rounded-[var(--tp-radius-card)] border p-3" style={{ borderColor: "var(--tp-b-2)", background: "var(--tp-bg-2)" }}>
            <div className="text-[13px] font-semibold text-[var(--tp-t-1)]">{result.title}</div>
            {result.objectives.length > 0 && (
              <ul className="mt-2 list-disc pl-5 text-[13px] text-[var(--tp-t-4)]">
                {result.objectives.map((o, i) => (
                  <li key={`obj-${i}`}>{o}</li>
                ))}
              </ul>
            )}
            <table className="mt-3 w-full text-[13px]" style={{ color: "var(--tp-t-1)" }}>
              <thead>
                <tr style={{ color: "var(--tp-t-4)" }}>
                  <th className="py-1 pr-2 text-left font-medium">{t("editor.table.time")}</th>
                  <th className="py-1 pr-2 text-left font-medium">{t("editor.table.phase")}</th>
                  <th className="py-1 pr-2 text-left font-medium">{t("editor.table.lta")}</th>
                  <th className="py-1 pr-2 text-left font-medium">{t("editor.table.socialForm")}</th>
                  <th className="py-1 text-left font-medium">{t("editor.table.media")}</th>
                </tr>
              </thead>
              <tbody>
                {result.phases.map((p, i) => (
                  <tr key={`ph-${i}`} style={{ borderTop: "1px solid var(--tp-b-1)" }}>
                    <td className="py-1 pr-2 align-top whitespace-nowrap">{p.time}</td>
                    <td className="py-1 pr-2 align-top">{p.phase}</td>
                    <td className="py-1 pr-2 align-top">{p.teachingArrangement}</td>
                    <td className="py-1 pr-2 align-top">{p.socialForm}</td>
                    <td className="py-1 align-top">{p.media}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Dialog>
  );
}
