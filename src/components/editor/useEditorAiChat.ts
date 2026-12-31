import { useCallback, useEffect, useRef, useState } from "react";
import type { Editor as TipTapEditor } from "@tiptap/react";
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { listen as tauriListen } from "@tauri-apps/api/event";
import { doesV3ModelSupportThinking } from "../../ai/modelCatalog";
import { useAppStore, type ChatContextBudget, type ChatMessage, type LessonData, type ScoredChunk, type SubjectDbInfo } from "../../store";
import { useTranslation } from "../../i18n/useTranslation";
import { normalizeAiFragmentOutput } from "../../utils/aiText";
import { lessonDocumentKey } from "../../utils/lessonIdentity";
import type { AiChatMessage } from "./AiChatPanel";
import {
  buildRetrievalBlock,
  buildSelectionTransformPrompt,
  CHARS_PER_TOKEN_ESTIMATE,
  computeChatPromptBudget,
  createChatContextBudget,
  dedupeRagCitations,
  estimateTokens,
  formatLessonContextText,
  formatRagExcerpts,
  selectBoundedHistoryMessages,
  type RetrievalState,
} from "./aiChatHelpers";
import type { SelectedTextRange } from "./EditorContextMenu";
import {
  getLoreBridgeStatus,
  listLoreBridgeBooks,
  loreHitsToScoredChunks,
  openCitationSource,
  searchLoreBridge,
  type LoreBridgeBook,
  type LoreBridgeStatus,
} from "./loreBridge";
import { formatMaterialCitation, insertMaterialCitationIntoEditor } from "./materialCitation";
import { deriveRagQueryHints } from "./ragQueryHints";
import type { KnowledgeSource, LoreScope, SubjectDbScope } from "./SubjectDbPicker";

// Chat is session-level, not persisted to disk. Keeping it in a module-level
// cache keyed by document identity means remounting the editor (which we do to
// reset TipTap's undo history between lessons) does not drop the conversation.
const MAX_CHAT_CACHE_DOCUMENTS = 40;
const chatCacheByDocument = new Map<string, AiChatMessage[]>();
let lastChatDocumentId: string | null = null;

interface UseEditorAiChatParams {
  editor: TipTapEditor | null;
  vaultPath: string | null;
  activeFilePath: string | null;
  activeFileContent: LessonData | null;
  chatOpen: boolean;
  draftDialogOpen: boolean;
  aiEnabled: boolean;
  aiV3ChatModelId: string | null;
  aiV3RewriteModelId: string | null;
  aiV3ContextSize: number | null;
  aiPersistChats: boolean;
  aiChatHistoryLimit: number;
  aiTemperature: number;
  aiSystemPrompt: string;
  aiThinkingEnabled: boolean;
  aiTranslateTargetLanguage: string;
  aiRagRerankEnabled: boolean;
  loreBridgeEnabled?: boolean;
  loreBridgeVaultDir?: string | null;
  loreBridgeBinaryPath?: string | null;
  loreBridgeHybrid?: boolean;
  loreBridgeIncludeSolutions?: boolean;
  activeChatSource?: KnowledgeSource;
  activeChatDb: string | null;
  activeChatGrade: string | null;
  activeChatTopic: string | null;
  activeChatFile: string | null;
  activeLoreBook?: string | null;
  activeLoreSubject?: string | null;
  activeLoreKind?: string | null;
  topic: string;
  className: string;
  period: string;
  room: string;
  subject: string;
  plannedForInput: string;
  setAiStatusMessage: (msg: string | null) => void;
  setSubjectDatabases: (dbs: SubjectDbInfo[]) => void;
  setActiveChatSource?: (source: KnowledgeSource) => void;
  setActiveChatDb: (db: string | null) => void;
  setActiveChatGrade: (grade: string | null) => void;
  setActiveChatTopic: (topic: string | null) => void;
  setActiveChatFile: (file: string | null) => void;
  setActiveLoreBook?: (book: string | null) => void;
  setActiveLoreSubject?: (subject: string | null) => void;
  setActiveLoreKind?: (kind: string | null) => void;
  setChatContextBudget: (budget: ChatContextBudget | null) => void;
  logDebug: (source: string, action: string, detail?: string) => void;
}

/**
 * Encapsulates inline AI rewrite/translate actions and the streaming RAG-enabled
 * lesson AI chat state for the lesson editor.
 */
export function useEditorAiChat({
  editor,
  vaultPath,
  activeFilePath,
  activeFileContent,
  chatOpen,
  draftDialogOpen,
  aiEnabled,
  aiV3ChatModelId,
  aiV3RewriteModelId,
  aiV3ContextSize,
  aiPersistChats,
  aiChatHistoryLimit,
  aiTemperature,
  aiSystemPrompt,
  aiThinkingEnabled,
  aiTranslateTargetLanguage,
  aiRagRerankEnabled,
  loreBridgeEnabled = false,
  loreBridgeVaultDir = null,
  loreBridgeBinaryPath = null,
  loreBridgeHybrid = false,
  loreBridgeIncludeSolutions = true,
  activeChatSource = "local",
  activeChatDb,
  activeChatGrade,
  activeChatTopic,
  activeChatFile,
  activeLoreBook = null,
  activeLoreSubject = null,
  activeLoreKind = null,
  topic,
  className,
  period,
  room,
  subject,
  plannedForInput,
  setAiStatusMessage,
  setSubjectDatabases,
  setActiveChatSource,
  setActiveChatDb,
  setActiveChatGrade,
  setActiveChatTopic,
  setActiveChatFile,
  setActiveLoreBook,
  setActiveLoreSubject,
  setActiveLoreKind,
  setChatContextBudget,
  logDebug,
}: UseEditorAiChatParams) {
  const { t, language } = useTranslation();
  const [isAiBusy, setIsAiBusy] = useState(false);
  const [expandedThinking, setExpandedThinking] = useState<Set<string>>(new Set());
  const [effectiveChatModelName, setEffectiveChatModelName] = useState<string | null>(null);
  const [loreStatus, setLoreStatus] = useState<LoreBridgeStatus | null>(null);
  const [loreBooks, setLoreBooks] = useState<LoreBridgeBook[]>([]);
  const [localDatabasesSnapshot, setLocalDatabasesSnapshot] = useState<SubjectDbInfo[]>([]);
  const modelSupportsThinking = doesV3ModelSupportThinking(aiV3ChatModelId);
  const [chatInput, setChatInput] = useState("");
  const [isChatBusy, setIsChatBusy] = useState(false);
  const [chatMessages, setChatMessages] = useState<AiChatMessage[]>(() => {
    const initialDocumentId = activeFilePath
      ? lessonDocumentKey(vaultPath, activeFileContent, activeFilePath)
      : null;
    return initialDocumentId && aiPersistChats
      ? chatCacheByDocument.get(initialDocumentId) ?? []
      : [];
  });
  const ragChunksRef = useRef<ScoredChunk[]>([]);
  const activeStreamIdRef = useRef<string | null>(null);
  const activeSelectionRequestIdRef = useRef<string | null>(null);
  const chatBusyRef = useRef(false);
  const aiBusyRef = useRef(false);
  const chatMountedRef = useRef(true);
  const chatCancelledRef = useRef(false);
  const chatAttemptIdRef = useRef(0);
  const activeChatCleanupRef = useRef<(() => void) | null>(null);
  const chatMessagesRef = useRef(chatMessages);
  chatMessagesRef.current = chatMessages;
  const chatVaultPathRef = useRef(vaultPath);

  const stopAiStreaming = useCallback(async () => {
    chatCancelledRef.current = true;
    const id = activeStreamIdRef.current;
    if (!id) return;
    try {
      await tauriInvoke("ai_chat_cancel", { requestId: id });
    } catch (e) {
      console.error("stream cancel failed:", e);
    }
  }, []);

  useEffect(() => {
    chatMountedRef.current = true;
    return () => {
      chatMountedRef.current = false;
      activeChatCleanupRef.current?.();
      activeChatCleanupRef.current = null;
      void stopAiStreaming();
      const selectionRequestId = activeSelectionRequestIdRef.current;
      activeSelectionRequestIdRef.current = null;
      useAppStore.getState().setActiveSelectionAiRequest(null);
      if (selectionRequestId) {
        void tauriInvoke("ai_chat_cancel", { requestId: selectionRequestId }).catch((e) => {
          console.error("selection cancel failed:", e);
        });
      }
    };
  }, [stopAiStreaming]);

  const selectDb = useCallback((scope: SubjectDbScope) => {
    ragChunksRef.current = [];
    setActiveChatSource?.(scope.subject ? "local" : "off");
    setActiveChatDb(scope.subject || null);
    setActiveChatGrade(scope.grade);
    setActiveChatTopic(scope.topic);
    setActiveChatFile(scope.file);
  }, [setActiveChatSource, setActiveChatDb, setActiveChatGrade, setActiveChatTopic, setActiveChatFile]);

  const selectLoreScope = useCallback((scope: LoreScope) => {
    ragChunksRef.current = [];
    setActiveChatSource?.("lore");
    setActiveLoreBook?.(scope.book);
    setActiveLoreSubject?.(scope.subject);
    setActiveLoreKind?.(scope.kind);
  }, [setActiveChatSource, setActiveLoreBook, setActiveLoreSubject, setActiveLoreKind]);

  const chatDocumentId = activeFilePath
    ? lessonDocumentKey(vaultPath, activeFileContent, activeFilePath)
    : null;

  // Keep the session-level chat cache current across editor remounts, bounded
  // as an LRU so old lessons/vaults cannot grow the cache without limit.
  useEffect(() => {
    if (chatDocumentId && aiPersistChats) {
      chatCacheByDocument.delete(chatDocumentId);
      chatCacheByDocument.set(chatDocumentId, chatMessages);
      while (chatCacheByDocument.size > MAX_CHAT_CACHE_DOCUMENTS) {
        const oldestKey = chatCacheByDocument.keys().next().value;
        if (oldestKey === undefined) break;
        chatCacheByDocument.delete(oldestKey);
      }
    }
  }, [chatDocumentId, aiPersistChats, chatMessages]);

  // A vault switch invalidates cached chats from the previous vault.
  useEffect(() => {
    if (chatVaultPathRef.current === vaultPath) return;
    chatVaultPathRef.current = vaultPath;
    chatCacheByDocument.clear();
    lastChatDocumentId = null;
  }, [vaultPath]);

  // Reset the knowledge-base scope when the document identity changes.
  useEffect(() => {
    if (lastChatDocumentId === chatDocumentId) {
      return;
    }
    lastChatDocumentId = chatDocumentId;
    setActiveChatSource?.("off");
    setActiveChatDb(null);
    setActiveChatGrade(null);
    setActiveChatTopic(null);
    setActiveChatFile(null);
    setActiveLoreBook?.(null);
    setActiveLoreSubject?.(null);
    setActiveLoreKind?.(null);
    setChatContextBudget(null);
    ragChunksRef.current = [];
  }, [
    chatDocumentId,
    setActiveChatSource,
    setActiveChatDb,
    setActiveChatGrade,
    setActiveChatTopic,
    setActiveChatFile,
    setActiveLoreBook,
    setActiveLoreSubject,
    setActiveLoreKind,
    setChatContextBudget,
  ]);

  const getSelectedTextRange = useCallback((): SelectedTextRange | null => {
    if (!editor) {
      return null;
    }

    const { from, to, empty } = editor.state.selection;
    if (empty) {
      return null;
    }

    const selectedText = editor.state.doc.textBetween(from, to, "\n", " ").trim();
    if (!selectedText) {
      return null;
    }

    return { from, to, selectedText };
  }, [editor]);

  const getSelectionValidationError = useCallback(
    (selection: SelectedTextRange): string | null => {
      if (!editor) {
        return t("editor.chat.notReady");
      }

      const docSize = editor.state.doc.content.size;
      const from = Math.max(0, Math.min(selection.from, docSize));
      const to = Math.max(from, Math.min(selection.to, docSize));

      if (from === to) {
        return t("editor.chat.selectTextFirst");
      }

      const $from = editor.state.doc.resolve(from);
      const $to = editor.state.doc.resolve(Math.max(from, to - 1));

      // Ensure both ends sit in the same textblock (paragraph / heading / cell).
      if ($from.parent !== $to.parent) {
        return t("editor.chat.singleBlockSelection");
      }

      // Inline atoms (material links, hard breaks) cannot be represented by
      // plain text and would be destroyed by replacing the selection.
      let hasUnsupportedInline = false;
      editor.state.doc.nodesBetween(from, to, (node) => {
        if (node.isInline && !node.isText) {
          hasUnsupportedInline = true;
          return false;
        }
        return true;
      });
      if (hasUnsupportedInline) {
        return t("editor.chat.unsupportedInlineSelection");
      }

      return null;
    },
    [editor, t],
  );

  const runAiSelectionAction = useCallback(
    async (
      mode: "rewrite" | "translate",
      explicitSelection?: SelectedTextRange | null,
      options?: { tone?: string; language?: string },
    ) => {
      if (!editor) return;
      if (aiBusyRef.current) return;
      if (!aiEnabled) {
        setAiStatusMessage(t("editor.aiMenu.enableLocalAiFirst"));
        return;
      }

      const selectedRange = explicitSelection || getSelectedTextRange();
      if (!selectedRange) {
        setAiStatusMessage(t("editor.aiMenu.selectTextFirst"));
        return;
      }

      const validationError = getSelectionValidationError(selectedRange);
      if (validationError) {
        setAiStatusMessage(validationError);
        return;
      }

      const selectedRangeText = editor.state.doc
        .textBetween(selectedRange.from, selectedRange.to, "\n", " ");
      const sourceText = selectedRangeText.trim();
      if (!sourceText) {
        setAiStatusMessage(t("editor.aiMenu.selectedTextEmpty"));
        return;
      }
      const leadingWhitespace =
        selectedRangeText.slice(0, selectedRangeText.length - selectedRangeText.trimStart().length);
      const trailingWhitespace =
        selectedRangeText.slice(selectedRangeText.trimEnd().length);

      const tone = options?.tone ?? "improve";
      const targetLang = options?.language ?? aiTranslateTargetLanguage;
      const prompt = buildSelectionTransformPrompt(mode, sourceText, tone, targetLang);
      const rewriteSystemPrompt =
        mode === "rewrite"
          ? t("aiPrompts.rewriteSystem")
          : t("aiPrompts.translateSystem", { language: targetLang });
      const statusLabel =
        mode === "translate"
          ? t("editor.chat.translating", { language: targetLang })
          : tone === "improve"
            ? t("editor.chat.rewriting")
            : t("editor.chat.rewritingWithTone", { tone });

      aiBusyRef.current = true;
      setIsAiBusy(true);
      setAiStatusMessage(statusLabel);
      logDebug("ai", "rewrite-translate-invoke", `${mode} | v3 engine auto-model | temp=0.35`);
      const requestId = `rewrite-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      activeSelectionRequestIdRef.current = requestId;
      useAppStore.getState().setActiveSelectionAiRequest(requestId);

      try {
        const result = await tauriInvoke<{
          text: string;
          finishReason?: string | null;
          finish_reason?: string | null;
        }>("ai_generate_text_v2", {
          requestId,
          modelId: aiV3RewriteModelId ?? undefined,
          prompt,
          systemPrompt: rewriteSystemPrompt,
          temperature: 0.35,
          numCtx: aiV3ContextSize,
        });
        if (!chatMountedRef.current || editor.isDestroyed) return;

        if ((result.finishReason ?? result.finish_reason) === "length") {
          throw new Error(t("editor.chat.truncatedResponse"));
        }

        const transformedText = normalizeAiFragmentOutput(result.text, sourceText);
        if (!transformedText) {
          throw new Error(t("editor.chat.emptyResponse"));
        }

        if (getSelectionValidationError(selectedRange)) {
          throw new Error(t("editor.chat.selectionChanged"));
        }

        const currentSelectionText = editor.state.doc.textBetween(
          selectedRange.from,
          selectedRange.to,
          "\n",
          " ",
        );
        if (currentSelectionText !== selectedRangeText) {
          throw new Error(t("editor.chat.selectionContentChanged"));
        }

        const transaction = editor.state.tr.insertText(
          `${leadingWhitespace}${transformedText}${trailingWhitespace}`,
          selectedRange.from,
          selectedRange.to,
        );
        editor.view.dispatch(transaction);
        editor.view.focus();

        setAiStatusMessage(
          mode === "rewrite" ? t("editor.chat.rewriteDone") : t("editor.chat.translateDone"),
        );
      } catch (error) {
        if (!chatMountedRef.current || editor.isDestroyed) return;
        const errorMessage = error instanceof Error ? error.message : String(error);
        if (errorMessage === "cancelled") {
          setAiStatusMessage("");
          return;
        }
        console.error("AI action failed:", error);
        setAiStatusMessage(t("editor.chat.failed", { error: String(error) }));
      } finally {
        if (activeSelectionRequestIdRef.current === requestId) {
          activeSelectionRequestIdRef.current = null;
          useAppStore.getState().setActiveSelectionAiRequest(null);
        }
        aiBusyRef.current = false;
        if (chatMountedRef.current && !editor.isDestroyed) {
          setIsAiBusy(false);
        }
      }
    },
    [
      aiEnabled,
      aiV3RewriteModelId,
      aiV3ContextSize,
      aiTranslateTargetLanguage,
      editor,
      getSelectedTextRange,
      getSelectionValidationError,
      logDebug,
      setAiStatusMessage,
      t,
    ],
  );

  const buildLessonContextText = useCallback(
    (maxChars = 10000): string => (editor ? formatLessonContextText(editor.getJSON(), maxChars) : ""),
    [editor],
  );

  const handleSubmitChat = useCallback(async (overrideText?: string) => {
    if (!aiEnabled) {
      setAiStatusMessage(t("editor.aiMenu.enableLocalAiFirst"));
      return;
    }

    const userText = (overrideText ?? chatInput).trim();
    if (!userText || chatBusyRef.current) {
      return;
    }
    chatBusyRef.current = true;
    chatCancelledRef.current = false;
    const attemptId = ++chatAttemptIdRef.current;
    const isAttemptCancelled = () =>
      !chatMountedRef.current || chatCancelledRef.current || chatAttemptIdRef.current !== attemptId;
    const assistantId = `assistant-${Date.now()}`;
    let assistantMessageAdded = false;
    let streamText = "";
    let streamThinking = "";

    const userMessage: AiChatMessage = {
      id: `user-${Date.now()}`,
      role: "user",
      text: userText,
      timestamp: Date.now(),
    };

    // Snapshot history BEFORE appending this message: React may flush the
    // appended message before the async model lookup resumes, which would
    // otherwise duplicate the current question in history + questionContent.
    const historyBeforeCurrent = chatMessagesRef.current;
    setChatMessages((previous) => [...previous, userMessage]);
    setChatInput("");
    setIsChatBusy(true);
    setAiStatusMessage(t("editor.chat.thinkingOn"));

    try {
      let modelNumCtx = 16384;
      let modelSupportsThinkingNow = modelSupportsThinking;
      try {
        const info = await tauriInvoke<{
          id: string | null;
          numCtx: number;
          supportsThinking: boolean;
        }>("ai_effective_model", {
          modelId: aiV3ChatModelId ?? null,
          numCtx: aiV3ContextSize,
        });
        if (info.numCtx > 0) modelNumCtx = info.numCtx;
        modelSupportsThinkingNow = info.supportsThinking;
      } catch {
        /* fall back to conservative defaults */
      }
      if (isAttemptCancelled()) throw new Error("cancelled");

      const { thinkMode, effectiveNumPredict, promptBudget } = computeChatPromptBudget(
        modelNumCtx,
        aiThinkingEnabled,
        modelSupportsThinkingNow,
      );

      const effectiveSystemPrompt = aiSystemPrompt || t("aiPrompts.chatSystem");
      const systemTokens = estimateTokens(effectiveSystemPrompt);
      const userTokens = estimateTokens(userText);
      const maxHistoryTokens = Math.floor(promptBudget * 0.25);
      const { messages: recentMessages, tokens: historyTokens } = selectBoundedHistoryMessages(
        historyBeforeCurrent,
        aiChatHistoryLimit,
        maxHistoryTokens,
      );

      const remainingBudget = promptBudget - systemTokens - userTokens - historyTokens - 64;
      const contextBudget = Math.max(512, remainingBudget);
      const loreReady = Boolean(loreBridgeEnabled && loreBridgeVaultDir);
      const hints = deriveRagQueryHints({
        query: userText,
        lessonSubject: subject,
        lessonClassName: className,
        localDatabases: localDatabasesSnapshot,
        loreBooks,
      });
      const useLoreLive = activeChatSource === "lore" && loreReady;
      const useLocalOnly = activeChatSource === "local" && Boolean(activeChatDb && vaultPath);
      const hasKnowledgeBase = useLoreLive || useLocalOnly;
      const lessonTokenBudget = hasKnowledgeBase
        ? Math.max(256, Math.floor(contextBudget * 0.6))
        : contextBudget;
      const contextText = buildLessonContextText(
        Math.max(1000, Math.floor(lessonTokenBudget * CHARS_PER_TOKEN_ESTIMATE)),
      );

      const metaLines: string[] = [];
      if (topic) metaLines.push(`${t("editor.meta.topic")}: ${topic}`);
      if (className) metaLines.push(`${t("editor.meta.className")}: ${className}`);
      if (period) metaLines.push(`${t("editor.meta.period")}: ${period}`);
      if (room) metaLines.push(`${t("editor.meta.room")}: ${room}`);
      if (subject) metaLines.push(`${t("editor.meta.subject")}: ${subject}`);
      if (plannedForInput) metaLines.push(`${t("editor.meta.plannedFor")}: ${plannedForInput}`);
      const metaHeader = metaLines.length > 0 ? metaLines.join("\n") + "\n" : "";

      const lessonBlock = `${metaHeader}${contextText}`.trim() || "(empty lesson plan — no content yet)";
      const lessonTokens = estimateTokens(lessonBlock);
      const lessonContext = `<lesson_plan>\n${lessonBlock}\n</lesson_plan>`;

      let ragContext = "";
      let ragTokens = 0;
      let ragResults: ScoredChunk[] = [];
      let ragState: RetrievalState = "none";
      const ragScopeLabel = useLoreLive
        ? [
            "Lore",
            activeLoreBook || hints.matchedLoreSubject || t("subjectDb.loreAllBooks"),
            !activeLoreBook && hints.grade !== null ? `Kl. ${hints.grade}` : null,
            activeLoreKind,
          ]
            .filter(Boolean)
            .join(" > ")
        : [activeChatDb, activeChatGrade, activeChatTopic, activeChatFile]
            .filter(Boolean)
            .join(" > ");

      if (hasKnowledgeBase) {
        setAiStatusMessage(t("editor.chat.searchingKnowledge"));
        try {
          const ragTokenBudget = Math.max(0, remainingBudget - estimateTokens(lessonContext));
          // Allow short excerpts even below the average chunk size. Reserve
          // space for the XML envelope and try a second candidate if needed.
          const topK = ragTokenBudget < 50 ? 0 : Math.min(12, Math.max(2, Math.floor(ragTokenBudget / 220)));

          if (topK > 0) {
            const runLoreQuery = async (opts: {
              book: string | null;
              subjectFilter: string | null;
              gradeFilter: number | null;
              kindFilter: string | null;
              limit: number;
            }): Promise<ScoredChunk[]> => {
              if (!loreBridgeVaultDir) return [];
              const res = await searchLoreBridge({
                loreBin: loreBridgeBinaryPath,
                vaultDir: loreBridgeVaultDir,
                query: hints.cleanedQuery,
                book: opts.book,
                subject: opts.subjectFilter,
                grade: opts.gradeFilter,
                kind: opts.kindFilter,
                limit: opts.limit,
                hybrid: loreBridgeHybrid,
                rerank: aiRagRerankEnabled,
                includeSolutions: loreBridgeIncludeSolutions,
              });
              // Safe fallback: if a grade hint produced zero hits, retry without grade.
              if (res.results.length === 0 && opts.gradeFilter !== null) {
                const retry = await searchLoreBridge({
                  loreBin: loreBridgeBinaryPath,
                  vaultDir: loreBridgeVaultDir,
                  query: hints.cleanedQuery,
                  book: opts.book,
                  subject: opts.subjectFilter,
                  grade: null,
                  kind: opts.kindFilter,
                  limit: opts.limit,
                  hybrid: loreBridgeHybrid,
                  rerank: aiRagRerankEnabled,
                  includeSolutions: loreBridgeIncludeSolutions,
                });
                return loreHitsToScoredChunks(retry.results, language);
              }
              return loreHitsToScoredChunks(res.results, language);
            };

            let results: ScoredChunk[] = [];
            if (useLoreLive && loreBridgeVaultDir) {
              // Lore Live is automatic when no book is pinned: derive subject +
              // grade from the open lesson / prompt, falling back without grade
              // if strict filtering yields zero matches.
              const effectiveSubject = activeLoreBook
                ? activeLoreSubject
                : activeLoreSubject || hints.matchedLoreSubject;
              const effectiveGrade = activeLoreBook
                ? (hints.gradeFromQuery ? hints.grade : null)
                : hints.grade;
              results = await runLoreQuery({
                book: activeLoreBook,
                subjectFilter: effectiveSubject,
                gradeFilter: effectiveGrade,
                kindFilter: activeLoreKind,
                limit: topK,
              });
            } else {
              results = await tauriInvoke<ScoredChunk[]>("subject_db_query", {
                vaultPath,
                subject: activeChatDb,
                grade: activeChatGrade ?? null,
                topic: activeChatTopic ?? null,
                file: activeChatFile ?? null,
                query: userText,
                topK,
                rerank: aiRagRerankEnabled,
              });
            }
            const formattedRag = formatRagExcerpts(results, ragScopeLabel, ragTokenBudget, language);
            ragChunksRef.current = formattedRag.includedResults;
            ragResults = formattedRag.includedResults;
            ragContext = formattedRag.ragContext;
            ragTokens = formattedRag.ragTokens;
            ragState = ragResults.length ? "found" : results.length ? "insufficient_context" : "no_matches";
          } else {
            ragChunksRef.current = [];
            ragState = "insufficient_context";
          }

          if (ragState === "insufficient_context") {
            setAiStatusMessage(t("editor.chat.insufficientKnowledgeContext", { scope: ragScopeLabel }));
          } else if (ragState === "no_matches") {
            setAiStatusMessage(t("editor.chat.noKnowledgeMatches", { scope: ragScopeLabel }));
            console.warn(`RAG: no chunks found in ${ragScopeLabel}`);
          } else if (ragState === "found") {
            setAiStatusMessage(t("editor.chat.thinkingOn"));
          }
          logDebug(
            "ai",
            "rag-results",
            `db=${activeChatDb} | grade=${activeChatGrade ?? "-"} | topic=${activeChatTopic ?? "-"} | file=${activeChatFile ?? "-"} | state=${ragState} | results=${ragChunksRef.current.length}`,
          );
        } catch (e) {
          ragState = "failed";
          setAiStatusMessage(t("editor.chat.knowledgeSearchFailed"));
          console.error("RAG query failed:", e);
          logDebug("ai", "rag-error", String(e));
        }
      }

      if (isAttemptCancelled()) throw new Error("cancelled");
      const retrievalBlock = buildRetrievalBlock(ragState, ragScopeLabel, ragContext);
      const questionContent = retrievalBlock ? `${retrievalBlock}\n\n${userText}` : userText;

      const estimatePromptTokens =
        lessonTokens + historyTokens + systemTokens + estimateTokens(questionContent) + 64;
      setChatContextBudget(
        createChatContextBudget({
          modelNumCtx,
          usedByLesson: lessonTokens,
          usedByHistory: historyTokens,
          usedByRag: ragTokens,
          usedBySystem: systemTokens,
          usedByUser: userTokens,
          reservedOutput: effectiveNumPredict,
          promptTokensTotal: estimatePromptTokens,
        }),
      );

      // Tokenize each distinct text once per request. With no retrieval
      // questionContent and userText are the same string; empty fields are
      // skipped entirely.
      const tokenizeTexts: string[] = [];
      const tokenIndexByText = new Map<string, number>();
      const registerTokenText = (text: string): number | null => {
        if (!text) return null;
        const existing = tokenIndexByText.get(text);
        if (existing !== undefined) return existing;
        const index = tokenizeTexts.length;
        tokenizeTexts.push(text);
        tokenIndexByText.set(text, index);
        return index;
      };
      const lessonTokenIndex = registerTokenText(lessonContext);
      const ragTokenIndex = registerTokenText(ragContext);
      const systemTokenIndex = registerTokenText(effectiveSystemPrompt);
      const questionTokenIndex = registerTokenText(questionContent);
      const userTokenIndex = registerTokenText(userText);
      const historyTokenIndices = recentMessages.map((m) =>
        registerTokenText(m.text),
      );

      let exactCounts: number[] | null = null;
      if (tokenizeTexts.length > 0) {
        try {
          exactCounts = await tauriInvoke<number[]>("ai_count_tokens", {
            modelId: aiV3ChatModelId ?? null,
            numCtx: aiV3ContextSize,
            texts: tokenizeTexts,
          });
        } catch {
          /* engine idle — estimates are fine for the bar */
        }
      }
      if (isAttemptCancelled()) throw new Error("cancelled");

      const countExact = (index: number | null, fallbackText: string) =>
        index !== null && exactCounts && exactCounts[index] !== undefined
          ? exactCounts[index]
          : estimateTokens(fallbackText);

      const lessonTokensExact = countExact(lessonTokenIndex, lessonContext);
      const ragTokensExact = countExact(ragTokenIndex, ragContext);
      const systemTokensExact = countExact(systemTokenIndex, effectiveSystemPrompt);
      const userTokensExact = countExact(questionTokenIndex, questionContent);
      const userOnlyTokensExact = countExact(userTokenIndex, userText);
      let activeHistoryMessages = [...recentMessages];
      let activeHistoryTokenCounts = recentMessages.map((msg, index) =>
        countExact(historyTokenIndices[index] ?? null, msg.text),
      );
      let historyTokensExact = activeHistoryTokenCounts.reduce(
        (sum, tokens) => sum + tokens,
        0,
      );
      const promptTokensForHistory = () =>
        lessonTokensExact + systemTokensExact + userTokensExact + historyTokensExact + 64;

      // If exact counts exceed the window, drop the oldest optional history
      // first and recalculate from the per-message counts already fetched.
      while (
        modelNumCtx - promptTokensForHistory() - 64 < 256 &&
        activeHistoryMessages.length > 0
      ) {
        historyTokensExact -= activeHistoryTokenCounts[0] ?? 0;
        activeHistoryMessages = activeHistoryMessages.slice(1);
        activeHistoryTokenCounts = activeHistoryTokenCounts.slice(1);
      }

      const promptTokensExact = promptTokensForHistory();
      const availableOutputTokens = modelNumCtx - promptTokensExact - 64;
      if (availableOutputTokens < 256) {
        throw new Error(t("editor.chat.contextTooLong"));
      }
      const finalNumPredict = Math.max(
        256,
        Math.min(effectiveNumPredict, availableOutputTokens),
      );
      setChatContextBudget(
        createChatContextBudget({
          modelNumCtx,
          usedByLesson: lessonTokensExact,
          usedByHistory: historyTokensExact,
          usedByRag: ragTokensExact,
          usedBySystem: systemTokensExact,
          usedByUser: userOnlyTokensExact,
          reservedOutput: finalNumPredict,
          promptTokensTotal: promptTokensExact,
        }),
      );

      const messages: ChatMessage[] = [
        { role: "system", content: effectiveSystemPrompt },
        { role: "user", content: lessonContext },
        { role: "assistant", content: t("editor.chat.contextReceived") },
        ...activeHistoryMessages.map((msg) => ({
          role: msg.role as "user" | "assistant",
          content: msg.text,
        })),
        { role: "user", content: questionContent },
      ];

      logDebug(
        "ai",
        "chat-invoke",
        `model=${aiV3ChatModelId ?? "auto"} | ctx=${modelNumCtx} | predict=${finalNumPredict} | messages=${messages.length} | rag=${ragState}${ragTokens > 0 ? ` +${ragTokens}` : ""} | prompt=${promptTokensExact} | history=${historyTokensExact} | lesson=${lessonTokens} | think=${String(thinkMode)}`,
      );

      const requestId = `chat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      if (isAttemptCancelled()) throw new Error("cancelled");
      activeStreamIdRef.current = requestId;

      const ragCitations = dedupeRagCitations(ragResults);
      assistantMessageAdded = true;
      setChatMessages((previous) => [
        ...previous,
        {
          id: assistantId,
          role: "assistant",
          text: "",
          citations: ragCitations.length > 0 ? ragCitations : undefined,
          timestamp: Date.now(),
        },
      ]);

      const applyStream = () => {
        setChatMessages((previous) =>
          previous.map((m) =>
            m.id === assistantId
              ? { ...m, text: streamText, thinking: streamThinking || undefined }
              : m,
          ),
        );
      };

      await new Promise<void>((resolve, reject) => {
        let unlistenFn: (() => void) | null = null;
        const cleanup = () => {
          unlistenFn?.();
          unlistenFn = null;
          activeChatCleanupRef.current = null;
        };
        activeChatCleanupRef.current = () => {
          cleanup();
          reject(new Error("cancelled"));
        };
        tauriListen<{
          kind: string;
          text?: string | null;
          error?: string | null;
          finish?: string | null;
        }>(`ai-stream-${requestId}`, (event) => {
          const payload = event.payload;
          if (payload.kind === "chunk" && payload.text) {
            streamText += payload.text;
            applyStream();
          } else if (payload.kind === "thinking" && payload.text) {
            streamThinking += payload.text;
            applyStream();
          } else if (payload.kind === "done") {
            cleanup();
            if (payload.error === "cancelled" || isAttemptCancelled()) {
              reject(new Error("cancelled"));
              return;
            }
            if (payload.error) {
              reject(new Error(payload.error));
              return;
            }
            resolve();
          } else if (payload.kind === "error") {
            cleanup();
            reject(new Error(payload.error ?? "stream error"));
          }
        })
          .then((unlisten) => {
            if (isAttemptCancelled()) {
              unlisten();
              cleanup();
              reject(new Error("cancelled"));
              return;
            }
            unlistenFn = unlisten;
            return tauriInvoke("ai_chat", {
              requestId,
              messages,
              temperature: aiTemperature,
              maxTokens: finalNumPredict,
              thinking: thinkMode,
              modelId: aiV3ChatModelId ?? undefined,
              numCtx: aiV3ContextSize,
            });
          })
          .catch((err) => {
            cleanup();
            reject(err);
          });
      });

      if (isAttemptCancelled()) throw new Error("cancelled");
      activeStreamIdRef.current = null;
      const assistantText = streamText.trim() || t("editor.chat.noResponse");
      setChatMessages((previous) =>
        previous.map((m) =>
          m.id === assistantId
            ? { ...m, text: assistantText, thinking: streamThinking || undefined }
            : m,
        ),
      );
      setAiStatusMessage(ragState === "insufficient_context"
        ? t("editor.chat.insufficientKnowledgeContext", { scope: ragScopeLabel })
        : t("editor.chat.done"));
    } catch (error) {
      if (!chatMountedRef.current) return;
      const wasCancelled =
        isAttemptCancelled() || (error instanceof Error && error.message === "cancelled");
      if (wasCancelled) {
        if (assistantMessageAdded && !streamText.trim()) {
          setChatMessages((previous) => previous.filter((m) => m.id !== assistantId));
        }
        setAiStatusMessage("");
        return;
      }
      console.error("AI chat failed:", error);
      const errorText = t("editor.errors.aiRewriteFailed", { error: String(error) });
      setAiStatusMessage(t("editor.chat.failed", { error: String(error) }));
      setChatMessages((previous) => {
        if (assistantMessageAdded && !streamText.trim()) {
          return previous.map((m) =>
            m.id === assistantId ? { ...m, text: errorText } : m,
          );
        }
        return [
          ...previous,
          {
            id: `assistant-error-${Date.now()}`,
            role: "assistant",
            text: errorText,
            timestamp: Date.now(),
          },
        ];
      });
    } finally {
      activeStreamIdRef.current = null;
      chatBusyRef.current = false;
      if (chatMountedRef.current) setIsChatBusy(false);
    }
  }, [
    aiEnabled,
    aiV3ChatModelId,
    aiV3ContextSize,
    aiChatHistoryLimit,
    aiTemperature,
    aiSystemPrompt,
    aiThinkingEnabled,
    aiRagRerankEnabled,
    loreBridgeEnabled,
    loreBridgeVaultDir,
    loreBridgeBinaryPath,
    loreBridgeHybrid,
    loreBridgeIncludeSolutions,
    activeChatSource,
    activeLoreBook,
    activeLoreSubject,
    activeLoreKind,
    localDatabasesSnapshot,
    loreBooks,
    modelSupportsThinking,
    buildLessonContextText,
    chatInput,
    topic,
    className,
    period,
    room,
    subject,
    plannedForInput,
    logDebug,
    activeChatDb,
    activeChatGrade,
    activeChatTopic,
    activeChatFile,
    vaultPath,
    setChatContextBudget,
    setAiStatusMessage,
    t,
    language,
  ]);

  useEffect(() => {
    if (!aiEnabled) {
      setEffectiveChatModelName(null);
      return;
    }
    let cancelled = false;
    void tauriInvoke<{ name: string | null }>("ai_effective_model", {
      modelId: aiV3ChatModelId ?? null,
      numCtx: aiV3ContextSize,
    })
      .then((info) => {
        if (!cancelled) setEffectiveChatModelName(info.name ?? null);
      })
      .catch(() => {
        if (!cancelled) setEffectiveChatModelName(null);
      });
    return () => {
      cancelled = true;
    };
  }, [aiEnabled, aiV3ChatModelId, aiV3ContextSize, chatOpen, draftDialogOpen]);

  useEffect(() => {
    if ((!chatOpen && !draftDialogOpen) || !vaultPath) return;
    tauriInvoke<SubjectDbInfo[]>("subject_db_list", { vaultPath })
      .then((dbs) => {
        const list = Array.isArray(dbs) ? dbs : [];
        setLocalDatabasesSnapshot(list);
        setSubjectDatabases(list);
      })
      .catch(() => {});
  }, [chatOpen, draftDialogOpen, vaultPath, setSubjectDatabases]);

  useEffect(() => {
    if (!chatOpen || !loreBridgeEnabled) return;
    let cancelled = false;
    void getLoreBridgeStatus({
      loreBin: loreBridgeBinaryPath,
      vaultDir: loreBridgeVaultDir,
    })
      .then((status) => {
        if (cancelled) return;
        setLoreStatus(status);
        if (status.available && status.vaultValid && loreBridgeVaultDir) {
          return listLoreBridgeBooks({
            loreBin: loreBridgeBinaryPath,
            vaultDir: loreBridgeVaultDir,
          }).then((books) => {
            if (!cancelled) setLoreBooks(books);
          });
        }
        setLoreBooks([]);
      })
      .catch((error) => {
        if (cancelled) return;
        setLoreStatus({
          available: false,
          binaryPath: null,
          version: null,
          vaultValid: false,
          vaultPath: null,
          bookCount: null,
          error: String(error),
        });
        setLoreBooks([]);
      });
    return () => {
      cancelled = true;
    };
  }, [chatOpen, loreBridgeEnabled, loreBridgeBinaryPath, loreBridgeVaultDir]);

  const insertCitationAsMaterial = useCallback(
    (citation: import("./aiChatHelpers").RagCitation, language: "en" | "de") => {
      if (!editor) return;
      const refText = formatMaterialCitation(citation, language);
      const res = insertMaterialCitationIntoEditor(editor, refText);
      if (res.ok) {
        setAiStatusMessage(
          res.target === "material-cell"
            ? t("editor.panels.materialInserted")
            : t("editor.panels.materialInsertedCursor"),
        );
        logDebug("ai", "insert-material-citation", `${res.target}:${refText}`);
      }
    },
    [editor, logDebug, setAiStatusMessage, t],
  );

  const openCitationFile = useCallback(
    async (citation: import("./aiChatHelpers").RagCitation) => {
      try {
        const res = await openCitationSource({
          vaultPath,
          loreVaultDir: loreBridgeVaultDir,
          loreBookSlug: citation.lore_book_slug ?? null,
          subject: citation.subject ?? null,
          grade: citation.grade ?? null,
          topic: citation.topic ?? null,
          sourceFile: citation.source,
          page: citation.page,
          // Open the real source file (PDF, DOCX, etc.) externally; the in-app
          // Preview modal already handles rendered Quellbild page PNGs.
          preferPageImage: false,
        });
        setAiStatusMessage(t("editor.panels.citationOpened"));
        logDebug("ai", "open-citation", `${res.kind}:${res.path}`);
      } catch (error) {
        setAiStatusMessage(
          t("editor.panels.citationOpenFailed", { error: String(error) }),
        );
        logDebug("ai", "open-citation-error", String(error));
      }
    },
    [loreBridgeVaultDir, logDebug, setAiStatusMessage, t, vaultPath],
  );

  return {
    isAiBusy,
    effectiveChatModelName,
    modelSupportsThinking,
    expandedThinking,
    setExpandedThinking,
    chatInput,
    setChatInput,
    isChatBusy,
    chatMessages,
    setChatMessages,
    stopAiStreaming,
    selectDb,
    selectLoreScope,
    insertCitationAsMaterial,
    openCitationFile,
    loreStatus,
    loreBooks,
    runAiSelectionAction,
    handleSubmitChat,
  };
}
