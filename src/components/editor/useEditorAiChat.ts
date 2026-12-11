import { useCallback, useEffect, useRef, useState } from "react";
import type { Editor as TipTapEditor, JSONContent } from "@tiptap/react";
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { listen as tauriListen } from "@tauri-apps/api/event";
import { doesV3ModelSupportThinking } from "../../ai/modelCatalog";
import type { ChatContextBudget, ChatMessage, LessonData, ScoredChunk, SubjectDbInfo } from "../../store";
import { useTranslation } from "../../i18n/useTranslation";
import { normalizeAiFragmentOutput } from "../../utils/aiText";
import { lessonDocumentKey } from "../../utils/lessonIdentity";
import type { AiChatMessage } from "./AiChatPanel";
import type { SelectedTextRange } from "./EditorContextMenu";
import type { SubjectDbScope } from "./SubjectDbPicker";

// Chat is session-level, not persisted to disk. Keeping it in a module-level
// cache keyed by document identity means remounting the editor (which we do to
// reset TipTap's undo history between lessons) does not drop the conversation.
const chatCacheByDocument = new Map<string, AiChatMessage[]>();
let lastChatDocumentId: string | null = null;

// Conservative ratio for German/English: exact counts from the engine
// tokenizer replace this where available.
const CHARS_PER_TOKEN_ESTIMATE = 3.5;
const MAX_LESSON_CONTEXT_CHARS = 500_000;

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

// Retrieved PDF text is untrusted. Prevent it from closing/opening the
// excerpt delimiter and injecting instructions outside the data block.
function sanitizeExcerptText(value: string): string {
  return value.replace(/<\/?excerpt\b[^>]*>/gi, "[excerpt]");
}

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
  activeChatDb: string | null;
  activeChatGrade: string | null;
  activeChatTopic: string | null;
  activeChatFile: string | null;
  topic: string;
  className: string;
  period: string;
  room: string;
  subject: string;
  plannedForInput: string;
  setAiStatusMessage: (msg: string | null) => void;
  setSubjectDatabases: (dbs: SubjectDbInfo[]) => void;
  setActiveChatDb: (db: string | null) => void;
  setActiveChatGrade: (grade: string | null) => void;
  setActiveChatTopic: (topic: string | null) => void;
  setActiveChatFile: (file: string | null) => void;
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
  activeChatDb,
  activeChatGrade,
  activeChatTopic,
  activeChatFile,
  topic,
  className,
  period,
  room,
  subject,
  plannedForInput,
  setAiStatusMessage,
  setSubjectDatabases,
  setActiveChatDb,
  setActiveChatGrade,
  setActiveChatTopic,
  setActiveChatFile,
  setChatContextBudget,
  logDebug,
}: UseEditorAiChatParams) {
  const { t } = useTranslation();
  const [isAiBusy, setIsAiBusy] = useState(false);
  const [expandedThinking, setExpandedThinking] = useState<Set<string>>(new Set());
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
  const chatBusyRef = useRef(false);
  const chatMountedRef = useRef(true);
  const chatCancelledRef = useRef(false);
  const chatAttemptIdRef = useRef(0);
  const activeChatCleanupRef = useRef<(() => void) | null>(null);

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
      void stopAiStreaming();
      activeChatCleanupRef.current?.();
      activeChatCleanupRef.current = null;
    };
  }, [stopAiStreaming]);

  const selectDb = useCallback((scope: SubjectDbScope) => {
    ragChunksRef.current = [];
    setActiveChatDb(scope.subject || null);
    setActiveChatGrade(scope.grade);
    setActiveChatTopic(scope.topic);
    setActiveChatFile(scope.file);
  }, [setActiveChatDb, setActiveChatGrade, setActiveChatTopic, setActiveChatFile]);

  const chatDocumentId = activeFilePath
    ? lessonDocumentKey(vaultPath, activeFileContent, activeFilePath)
    : null;

  // Keep the session-level chat cache current. The editor is remounted when
  // the document identity changes (to reset undo history), so this cache is
  // what preserves a conversation across lesson switches.
  useEffect(() => {
    if (chatDocumentId && aiPersistChats) {
      chatCacheByDocument.set(chatDocumentId, chatMessages);
    }
  }, [chatDocumentId, aiPersistChats, chatMessages]);

  // Reset the knowledge-base scope when the document identity changes. This
  // module-level marker survives the editor remount.
  useEffect(() => {
    if (lastChatDocumentId === chatDocumentId) {
      return;
    }
    lastChatDocumentId = chatDocumentId;
    setActiveChatDb(null);
    setActiveChatGrade(null);
    setActiveChatTopic(null);
    setActiveChatFile(null);
    setChatContextBudget(null);
    ragChunksRef.current = [];
  }, [
    chatDocumentId,
    setActiveChatDb,
    setActiveChatGrade,
    setActiveChatTopic,
    setActiveChatFile,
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
      const fromParent = $from.parent;
      const toParent = $to.parent;
      if (fromParent !== toParent) {
        return t("editor.chat.singleBlockSelection");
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
      if (!editor) {
        return;
      }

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

      const sourceText = editor.state.doc
        .textBetween(selectedRange.from, selectedRange.to, "\n", " ")
        .trim();
      if (!sourceText) {
        setAiStatusMessage(t("editor.aiMenu.selectedTextEmpty"));
        return;
      }

      const tone = options?.tone ?? "improve";
      const targetLang = options?.language ?? aiTranslateTargetLanguage;

      const toneInstruction: Record<string, string> = {
        improve: "Improve clarity, flow, and vocabulary while keeping the original meaning.",
        formal: "Rewrite in a formal, professional tone. Use precise language and proper structure.",
        casual: "Rewrite in a casual, conversational tone. Make it sound natural and approachable.",
        simple: "Rewrite in plain, simple language. Use short sentences and everyday words so anyone can understand.",
        engaging: "Rewrite in an engaging, energetic tone. Make it lively, vivid, and interesting.",
        concise: "Rewrite more concisely. Remove unnecessary words and filler while keeping the full meaning.",
      };

      const instruction =
        mode === "rewrite"
          ? [
              "You are a writing assistant. Your task is to REWRITE the text below.",
              "You MUST change the wording — do NOT return the same text.",
              toneInstruction[tone] ?? toneInstruction.improve,
              "Keep the same general length unless instructed to shorten.",
              "Return ONLY the rewritten text, nothing else — no labels, no quotes, no markdown.",
            ].join("\n")
          : [
              `You are a translator. Translate the text below into clear, natural ${targetLang}.`,
              "Return ONLY the translated text, nothing else — no labels, no quotes, no markdown.",
            ].join("\n");

      const prompt = `${instruction}\n\n${sourceText}`;

      const rewriteSystemPrompt =
        mode === "rewrite"
          ? t("aiPrompts.rewriteSystem")
          : t("aiPrompts.translateSystem", { language: targetLang });

      const statusLabel = mode === "translate"
        ? t("editor.chat.translating", { language: targetLang })
        : tone === "improve"
          ? t("editor.chat.rewriting")
          : t("editor.chat.rewritingWithTone", { tone });

      setIsAiBusy(true);
      setAiStatusMessage(statusLabel);
      logDebug(
        "ai",
        "rewrite-translate-invoke",
        `${mode} | v3 engine auto-model | temp=0.35`,
      );

      try {
        // AI v3: engine auto-selects the downloaded rewrite model (model pickers
        // return in the settings pass; the sidecar starts lazily on this call).
        const result = await tauriInvoke<{ text: string }>("ai_generate_text_v2", {
          modelId: aiV3RewriteModelId ?? undefined,
          prompt,
          systemPrompt: rewriteSystemPrompt,
          temperature: 0.35,
          numCtx: aiV3ContextSize,
        });

        const transformedText = normalizeAiFragmentOutput(result.text, sourceText);
        if (!transformedText) {
          throw new Error(t("editor.chat.emptyResponse"));
        }

        const selectionStillValid = !getSelectionValidationError(selectedRange);
        if (!selectionStillValid) {
          throw new Error(t("editor.chat.selectionChanged"));
        }

        const currentSelectionText = editor.state.doc
          .textBetween(selectedRange.from, selectedRange.to, "\n", " ")
          .trim();
        if (currentSelectionText !== sourceText) {
          throw new Error(t("editor.chat.selectionContentChanged"));
        }

        const transaction = editor.state.tr.insertText(
          transformedText,
          selectedRange.from,
          selectedRange.to,
        );
        editor.view.dispatch(transaction);
        editor.view.focus();

        setAiStatusMessage(
          mode === "rewrite"
            ? t("editor.chat.rewriteDone")
            : t("editor.chat.translateDone"),
        );
      } catch (error) {
        console.error("AI action failed:", error);
        setAiStatusMessage(t("editor.chat.failed", { error: String(error) }));
      } finally {
        setIsAiBusy(false);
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

  const buildLessonContextText = useCallback((maxChars = 10000): string => {
    if (!editor) {
      return "";
    }

    // Walk the TipTap document and emit structured plain text so the AI
    // can distinguish headings, paragraphs, list items, and table cells.
    function nodeToText(node: JSONContent, depth = 0): string {
      const indent = "  ".repeat(depth);
      switch (node.type) {
        case "heading": {
          const level = typeof node.attrs?.level === "number" ? node.attrs.level : 1;
          const prefix = "#".repeat(level) + " ";
          const text = (node.content ?? []).map((n) => nodeToText(n, 0)).join("").trim();
          return text ? `${prefix}${text}\n` : "";
        }
        case "paragraph": {
          const text = (node.content ?? []).map((n) => nodeToText(n, 0)).join("").trim();
          return text ? `${text}\n` : "\n";
        }
        case "bulletList":
        case "orderedList": {
          return (node.content ?? []).map((n) => nodeToText(n, depth)).join("");
        }
        case "listItem": {
          const text = (node.content ?? []).map((n) => nodeToText(n, 0)).join("").trim();
          return text ? `${indent}- ${text}\n` : "";
        }
        case "table": {
          return (node.content ?? []).map((n) => nodeToText(n, depth)).join("") + "\n";
        }
        case "tableRow": {
          const cells = (node.content ?? []).map((n) =>
            (n.content ?? []).map((c) => nodeToText(c, 0)).join("").replace(/\n/g, " ").trim(),
          );
          return `| ${cells.join(" | ")} |\n`;
        }
        case "text": {
          return node.text ?? "";
        }
        case "hardBreak": {
          return "\n";
        }
        case "doc": {
          return (node.content ?? []).map((n) => nodeToText(n, depth)).join("\n");
        }
        default: {
          if (node.content) {
            return node.content.map((n) => nodeToText(n, depth)).join("");
          }
          return node.text ?? "";
        }
      }
    }

    const structured = nodeToText(editor.getJSON()).trim();

    // Cap lesson context to preserve room for metadata + history + user prompt.
    const safeMaxChars = Math.max(
      1000,
      Math.min(MAX_LESSON_CONTEXT_CHARS, Math.floor(maxChars)),
    );
    const body = structured.length <= safeMaxChars
      ? structured
      : `${structured.slice(0, safeMaxChars)}\n\n[Content truncated at ${safeMaxChars} characters]`;

    return body || "(no body content yet)";
  }, [editor]);

  // Token estimation (conservative ratio for German/English; exact counts are
  // fetched from the engine tokenizer when available).
  const estimateTokens = useCallback((str: string): number => {
    return Math.ceil(str.length / CHARS_PER_TOKEN_ESTIMATE);
  }, []);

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

    setChatMessages((previous) => [...previous, userMessage]);
    setChatInput("");
    setIsChatBusy(true);
    setAiStatusMessage(t("editor.chat.thinkingOn"));

    try {
      // Resolve the model that will actually serve this request (explicit >
      // selected > auto), so budgeting uses its real context window rather
      // than the model currently loaded in the engine.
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

      // Thinking mode needs room for reasoning plus the answer. Reserve at
      // most 40% of the window for output and keep the server's 8192 cap.
      // This is only an upper bound: the model decides how much it needs.
      const thinkMode = aiThinkingEnabled && modelSupportsThinkingNow;
      const desiredNumPredict = thinkMode ? 8192 : 4096;
      const effectiveNumPredict = Math.max(
        512,
        Math.min(desiredNumPredict, 8192, Math.floor(modelNumCtx * 0.4)),
      );
      const promptBudget = Math.max(1024, modelNumCtx - effectiveNumPredict - 256);

      const effectiveSystemPrompt = aiSystemPrompt || t("aiPrompts.chatSystem");

      // Build conversation history (capped at the configured limit, then by
      // tokens so a long conversation cannot starve the lesson/RAG budget).
      const historyCandidates = chatMessages.slice(-aiChatHistoryLimit);
      const systemTokens = estimateTokens(effectiveSystemPrompt);
      const userTokens = estimateTokens(userText);
      const maxHistoryTokens = Math.floor(promptBudget * 0.25);
      const recentMessages: typeof historyCandidates = [];
      let historyTokens = 0;
      for (let i = historyCandidates.length - 1; i >= 0; i -= 1) {
        const message = historyCandidates[i];
        const messageTokens = estimateTokens(message.text);
        if (recentMessages.length > 0 && historyTokens + messageTokens > maxHistoryTokens) {
          break;
        }
        recentMessages.unshift(message);
        historyTokens += messageTokens;
      }

      // Allocate the remaining prompt budget: lesson first, then knowledge
      // base excerpts. When a DB is attached, cap the lesson at 60% so the
      // retrieved passages always get room; unused lesson room flows to RAG.
      const contextBudget = Math.max(
        512,
        promptBudget - systemTokens - userTokens - historyTokens - 64,
      );
      const hasKnowledgeBase = Boolean(activeChatDb && vaultPath);
      const lessonTokenBudget = hasKnowledgeBase
        ? Math.max(256, Math.floor(contextBudget * 0.6))
        : contextBudget;
      const lessonCharBudget = Math.max(
        1000,
        Math.floor(lessonTokenBudget * CHARS_PER_TOKEN_ESTIMATE),
      );
      const contextText = buildLessonContextText(lessonCharBudget);

      // Build metadata header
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

      // Fetch RAG chunks if a DB is selected.
      let ragContext = "";
      let ragTokens = 0;
      let ragResults: ScoredChunk[] = [];
      let ragState: "none" | "found" | "no_matches" | "failed" = "none";
      const ragScopeLabel = [activeChatDb, activeChatGrade, activeChatTopic, activeChatFile]
        .filter(Boolean)
        .join(" > ");

      if (hasKnowledgeBase) {
        setAiStatusMessage(t("editor.chat.searchingKnowledge"));
        try {
          const ragTokenBudget = Math.max(0, contextBudget - lessonTokens);
          const topK = Math.max(1, Math.min(12, Math.floor(ragTokenBudget / 220)));

          if (topK > 0) {
            const results = await tauriInvoke<ScoredChunk[]>("subject_db_query", {
              vaultPath,
              subject: activeChatDb,
              grade: activeChatGrade ?? null,
              topic: activeChatTopic ?? null,
              file: activeChatFile ?? null,
              query: userText,
              topK: topK,
            });
            ragChunksRef.current = [];
            ragResults = [];

            if (results.length > 0) {
              const excerpts: string[] = [];
              const includedResults: ScoredChunk[] = [];
              let usedTokens = 0;
              for (const r of results) {
                const excerpt = `\n<excerpt source="${escapeXmlAttr(r.source)}" page="${r.page}" subject="${escapeXmlAttr(r.subject)}" grade="${escapeXmlAttr(r.grade)}" topic="${escapeXmlAttr(r.topic)}">\n[${r.source}, p.${r.page}]\n${sanitizeExcerptText(r.text)}\n</excerpt>`;
                const excerptTokens = estimateTokens(excerpt);
                if (excerpts.length > 0 && usedTokens + excerptTokens > ragTokenBudget) break;
                excerpts.push(excerpt);
                includedResults.push(r);
                usedTokens += excerptTokens;
              }
              ragChunksRef.current = includedResults;
              ragResults = includedResults;
              if (excerpts.length > 0) {
                ragContext = `\n<knowledge_base status="found" matches="${excerpts.length}" scope="${escapeXmlAttr(ragScopeLabel)}">${excerpts.join("")}\n</knowledge_base>`;
                ragTokens = estimateTokens(ragContext);
                ragState = "found";
              } else {
                ragState = "no_matches";
              }
            } else {
              ragState = "no_matches";
            }
          } else {
            ragState = "no_matches";
          }

          if (ragState === "no_matches") {
            setAiStatusMessage(t("editor.chat.noKnowledgeMatches", { scope: ragScopeLabel }));
            console.warn(`RAG: no chunks found in ${ragScopeLabel}`);
          } else if (ragState === "found") {
            setAiStatusMessage(t("editor.chat.thinkingOn"));
          }
          logDebug("ai", "rag-results", `db=${activeChatDb} | grade=${activeChatGrade ?? "-"} | topic=${activeChatTopic ?? "-"} | file=${activeChatFile ?? "-"} | state=${ragState} | results=${ragChunksRef.current.length}`);
        } catch (e) {
          ragState = "failed";
          setAiStatusMessage(t("editor.chat.knowledgeSearchFailed"));
          console.error("RAG query failed:", e);
          logDebug("ai", "rag-error", String(e));
        }
      }

      if (isAttemptCancelled()) throw new Error("cancelled");
      // Knowledge-base state is attached to the final user turn so the stable
      // lesson/history prefix stays cache-friendly across follow-up messages.
      const retrievalBlock =
        ragState === "found"
          ? ragContext
          : ragState === "no_matches"
            ? `\n<knowledge_base status="no_matches" scope="${escapeXmlAttr(ragScopeLabel)}" />`
            : ragState === "failed"
              ? `\n<knowledge_base status="search_failed" scope="${escapeXmlAttr(ragScopeLabel)}" />`
              : "";
      const questionContent = retrievalBlock
        ? `${retrievalBlock}\n\n${userText}`
        : userText;

      const messages: ChatMessage[] = [
        { role: "system", content: effectiveSystemPrompt },
        { role: "user", content: lessonContext },
        { role: "assistant", content: t("editor.chat.contextReceived") },
        ...recentMessages.map((msg) => ({
          role: msg.role as "user" | "assistant",
          content: msg.text,
        })),
        { role: "user", content: questionContent },
      ];

      // Update the context bar before the exact tokenizer answers.
      // questionContent already contains the retrieval block, so RAG tokens
      // stay a display-only segment and are not added twice.
      const estimatePromptTokens =
        lessonTokens + historyTokens + systemTokens + estimateTokens(questionContent) + 64;
      setChatContextBudget({
        totalTokens: modelNumCtx,
        usedByLesson: lessonTokens,
        usedByHistory: historyTokens,
        usedByRag: ragTokens,
        usedBySystem: systemTokens,
        usedByUser: userTokens,
        freeTokens: Math.max(0, modelNumCtx - estimatePromptTokens - effectiveNumPredict),
      });

      // Exact token counts via the engine tokenizer (fallback: conservative
      // character estimate).
      let exactCounts: number[] | null = null;
      try {
        exactCounts = await tauriInvoke<number[]>("ai_count_tokens", {
          modelId: aiV3ChatModelId ?? null,
          numCtx: aiV3ContextSize,
          texts: [lessonContext, ragContext, effectiveSystemPrompt, questionContent, userText, ...recentMessages.map((m) => m.text)],
        });
      } catch {
        /* engine idle — estimates are fine for the bar */
      }
      if (isAttemptCancelled()) throw new Error("cancelled");
      const countExact = (index: number, str: string) =>
        exactCounts && exactCounts[index] !== undefined ? exactCounts[index] : estimateTokens(str);

      // Refresh the context bar with exact counts once the engine tokenizer answered
      const lessonTokensExact = countExact(0, lessonContext);
      const ragTokensExact = countExact(1, ragContext);
      const systemTokensExact = countExact(2, effectiveSystemPrompt);
      const userTokensExact = countExact(3, questionContent);
      const userOnlyTokensExact = countExact(4, userText);
      const historyTokensExact = recentMessages.reduce(
        (sum, msg, i) => sum + (exactCounts?.[5 + i] ?? estimateTokens(msg.text)),
        0,
      );
      const promptTokensExact =
        lessonTokensExact + systemTokensExact + userTokensExact + historyTokensExact + 64;

      // Never let prompt + answer exceed the target model's real window.
      const availableOutputTokens = modelNumCtx - promptTokensExact - 64;
      if (availableOutputTokens < 256) {
        throw new Error(t("editor.chat.contextTooLong"));
      }
      const finalNumPredict = Math.max(
        256,
        Math.min(effectiveNumPredict, availableOutputTokens),
      );
      setChatContextBudget({
        totalTokens: modelNumCtx,
        usedByLesson: lessonTokensExact,
        usedByHistory: historyTokensExact,
        usedByRag: ragTokensExact,
        usedBySystem: systemTokensExact,
        usedByUser: userOnlyTokensExact,
        freeTokens: Math.max(0, modelNumCtx - promptTokensExact - finalNumPredict),
      });

      logDebug(
        "ai",
        "chat-invoke",
        `model=${aiV3ChatModelId ?? "auto"} | ctx=${modelNumCtx} | predict=${finalNumPredict} | messages=${messages.length} | rag=${ragState}${ragTokens > 0 ? ` +${ragTokens}` : ""} | prompt=${promptTokensExact} | history=${historyTokens} | lesson=${lessonTokens} | think=${String(thinkMode)}`,
      );

      const requestId = `chat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      if (isAttemptCancelled()) throw new Error("cancelled");
      activeStreamIdRef.current = requestId;

      // Dedupe chunk hits into per-source/per-page citation chips for the answer.
      const ragCitations = Array.from(
        new Map(
          ragResults.map((r) => [`${r.source}:${r.page}`, { source: r.source, page: r.page }]),
        ).values(),
      );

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

      // AI v3: streaming relay — chunks arrive as ai-stream-{requestId} events.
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
            if (payload.error && payload.error !== "cancelled") {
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
          .then(() => {
            // Rust side streams via events; completion arrives as "done".
          })
          .catch((err) => {
            cleanup();
            reject(err);
          });
      });

      activeStreamIdRef.current = null;
      const assistantText = streamText.trim() || t("editor.chat.noResponse");
      setChatMessages((previous) =>
        previous.map((m) =>
          m.id === assistantId
            ? { ...m, text: assistantText, thinking: streamThinking || undefined }
            : m,
        ),
      );
      setAiStatusMessage(t("editor.chat.done"));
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
    modelSupportsThinking,
    buildLessonContextText,
    chatInput,
    chatMessages,
    topic,
    className,
    period,
    room,
    subject,
    plannedForInput,
    logDebug,
    estimateTokens,
    activeChatDb,
    activeChatGrade,
    activeChatTopic,
    activeChatFile,
    vaultPath,
    setChatContextBudget,
    setAiStatusMessage,
    t,
  ]);

  // Fetch subject DB list when chat or the draft dialog opens (so dropdown is populated)
  useEffect(() => {
    if ((!chatOpen && !draftDialogOpen) || !vaultPath) return;
    tauriInvoke<SubjectDbInfo[]>("subject_db_list", { vaultPath })
      .then((dbs) => setSubjectDatabases(dbs))
      .catch(() => {});
  }, [chatOpen, draftDialogOpen, vaultPath, setSubjectDatabases]);

  return {
    isAiBusy,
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
    runAiSelectionAction,
    handleSubmitChat,
  };
}
