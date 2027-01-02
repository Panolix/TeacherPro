import { useEffect, useId, useRef, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  Brain,
  ChevronDown,
  ExternalLink,
  Eye,
  MessageSquare,
  Plus,
  Sparkles,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { useAppStore, type SubjectDbInfo } from "../../store";
import { useTranslation } from "../../i18n/useTranslation";
import { AiMarkdown } from "./AiMarkdown";
import {
  citationLabel,
  filterCitedSources,
  formatSectionLabel,
  type RagCitation,
} from "./aiChatHelpers";
import type { LoreBridgeBook, LoreBridgeStatus } from "./loreBridge";
import { SubjectDbPicker, type KnowledgeSource, type LoreScope, type SubjectDbScope } from "./SubjectDbPicker";

export interface AiChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  thinking?: string;
  citations?: RagCitation[];
  timestamp: number;
}

interface Props {
  open: boolean;
  onClose: () => void;
  messages: AiChatMessage[];
  onClearMessages: () => void;
  input: string;
  onInputChange: (value: string) => void;
  onSend: (prompt?: string) => void;
  busy: boolean;
  modelId: string;
  modelTitle?: string;
  thinkingEnabled: boolean;
  onToggleThinking: () => void;
  modelSupportsThinking: boolean;
  expandedThinking: Set<string>;
  onToggleThinkingMessage: (id: string) => void;
  subjectDatabases: SubjectDbInfo[];
  activeDb: string | null;
  activeGrade: string | null;
  activeTopic: string | null;
  activeFile: string | null;
  onSelectDb: (scope: SubjectDbScope) => void;
  loreEnabled?: boolean;
  activeSource?: KnowledgeSource;
  onSelectSource?: (source: KnowledgeSource) => void;
  loreBooks?: LoreBridgeBook[];
  loreStatus?: LoreBridgeStatus | null;
  activeLoreBook?: string | null;
  activeLoreSubject?: string | null;
  activeLoreKind?: string | null;
  onSelectLoreScope?: (scope: LoreScope) => void;
  autoScopeLabel?: string | null;
  onInsertCitationMaterial?: (citation: RagCitation) => void;
  onPreviewCitation?: (citation: RagCitation) => void;
  onOpenCitation?: (citation: RagCitation) => void;
  streaming: boolean;
  onStopStreaming: () => void;
  onOpenDraftGenerator: () => void;
}

function formatTokens(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}

/**
 * Unified 2-size UI scale (suite parity with Lore & FolioScan):
 * - Header title: 14px semibold
 * - Body prose, controls, rows, buttons, badges & captions: 13px
 */
export function AiChatPanel({
  open,
  onClose,
  messages,
  onClearMessages,
  input,
  onInputChange,
  onSend,
  busy,
  modelId,
  modelTitle,
  thinkingEnabled,
  onToggleThinking,
  modelSupportsThinking,
  expandedThinking,
  onToggleThinkingMessage,
  subjectDatabases,
  activeDb,
  activeGrade,
  activeTopic,
  activeFile,
  onSelectDb,
  loreEnabled = false,
  activeSource = "off",
  onSelectSource,
  loreBooks = [],
  loreStatus = null,
  activeLoreBook = null,
  activeLoreSubject = null,
  activeLoreKind = null,
  onSelectLoreScope,
  autoScopeLabel = null,
  onInsertCitationMaterial,
  onPreviewCitation,
  onOpenCitation,
  streaming,
  onStopStreaming,
  onOpenDraftGenerator,
}: Props) {
  const { t, language } = useTranslation();
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const ctxPanelId = useId();
  const [ctxOpen, setCtxOpen] = useState(false);
  const [openCiteKey, setOpenCiteKey] = useState<string | null>(null);
  const [expandedSourcesMsg, setExpandedSourcesMsg] = useState<Set<string>>(new Set());
  const chatContextBudget = useAppStore((s) => s.chatContextBudget);

  useEffect(() => {
    if (!open) return;
    requestAnimationFrame(() => {
      chatScrollRef.current?.scrollTo({
        top: chatScrollRef.current.scrollHeight,
        behavior: "smooth",
      });
    });
  }, [open, messages, busy]);

  const toggleSourcesDrawer = (msgId: string) => {
    setExpandedSourcesMsg((prev) => {
      const next = new Set(prev);
      if (next.has(msgId)) next.delete(msgId);
      else next.add(msgId);
      return next;
    });
  };

  const usedTokens = chatContextBudget
    ? chatContextBudget.usedByLesson +
      chatContextBudget.usedByHistory +
      chatContextBudget.usedByRag +
      chatContextBudget.usedBySystem +
      chatContextBudget.usedByUser
    : 0;
  const totalTokens = chatContextBudget?.totalTokens ?? 0;
  const ctxPct =
    totalTokens > 0 ? Math.min(100, Math.round((usedTokens / totalTokens) * 100)) : 0;

  const lastMessage = messages[messages.length - 1];
  const streamingIntoLastAssistant = busy && lastMessage?.role === "assistant";

  return (
    <div
      inert={!open}
      aria-hidden={!open}
      role="dialog"
      aria-label={t("editor.panels.aiChat")}
      className={`fixed top-0 bottom-0 z-[var(--tp-z-drawer)] w-[336px] max-w-[336px] print:hidden flex flex-col transition-[left,opacity] duration-200 ease-out ${
        open ? "left-0 opacity-100" : "-left-[340px] opacity-0 pointer-events-none"
      }`}
    >
      <div className="flex flex-col h-full border-r border-[var(--tp-b-1)] bg-[var(--tp-bg-1)] shadow-2xl">
        {/* 48px Header */}
        <div className="flex h-[var(--tp-topbar-h)] shrink-0 items-center gap-2 border-b border-[var(--tp-b-1)] px-3">
          <MessageSquare className="w-4 h-4 shrink-0 text-[var(--tp-accent)]" />
          <span className="shrink-0 text-[14px] font-semibold text-[var(--tp-t-1)] whitespace-nowrap">
            {t("editor.panels.aiChat")}
          </span>
          <span
            title={modelTitle ?? modelId}
            className="ml-auto inline-flex h-[24px] min-w-0 max-w-[165px] shrink items-center truncate rounded-[6px] bg-[var(--tp-bg-3)] px-[9px] text-[13px] font-medium leading-none text-[var(--tp-t-2)]"
          >
            {modelId}
          </span>
          <button
            type="button"
            disabled={messages.length === 0}
            onClick={() => onClearMessages()}
            title={t("editor.panels.clearChatHistory")}
            aria-label={t("editor.panels.clearChatHistory")}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--tp-radius-control)] text-[var(--tp-t-3)] hover:bg-[var(--tp-danger-tint)] hover:text-[#f87171] disabled:opacity-40 disabled:cursor-default disabled:hover:bg-transparent disabled:hover:text-[var(--tp-t-3)]"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onClose()}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--tp-radius-control)] text-[var(--tp-t-3)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)]"
            title={t("editor.panels.closeAiChat")}
            aria-label={t("editor.panels.closeAiChat")}
          >
            <X className="h-[18px] w-[18px]" strokeWidth={2.15} />
          </button>
        </div>

        {/* Scope picker (Off | Local DB | Lore Live) */}
        <div className="shrink-0 border-b border-[var(--tp-b-1)] px-3 py-2">
          <SubjectDbPicker
            databases={subjectDatabases}
            value={{
              subject: activeDb,
              grade: activeGrade,
              topic: activeTopic,
              file: activeFile,
            }}
            onChange={onSelectDb}
            loreEnabled
            loreConfigured={loreEnabled}
            source={activeSource}
            onSourceChange={onSelectSource}
            loreBooks={loreBooks}
            loreStatus={loreStatus}
            loreValue={{
              book: activeLoreBook,
              subject: activeLoreSubject,
              kind: activeLoreKind,
            }}
            onLoreChange={onSelectLoreScope}
            autoScopeLabel={autoScopeLabel}
          />
        </div>

        {/* Messages */}
        <div
          ref={chatScrollRef}
          role="log"
          aria-live="polite"
          aria-relevant="additions"
          className="flex-1 overflow-y-auto bg-[var(--tp-bg-app)] px-3.5 py-3.5 space-y-4 [scrollbar-color:var(--tp-scrollbar-thumb)_var(--tp-scrollbar-track)] [&::-webkit-scrollbar]:w-1 [&::-webkit-scrollbar-track]:bg-[var(--tp-scrollbar-track)] [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-[var(--tp-scrollbar-thumb)]"
        >
          {messages.length === 0 && (
            <div className="flex h-full flex-col items-center justify-center gap-3">
              <p className="text-[13px] text-[var(--tp-t-3)] text-center max-w-xs leading-relaxed">
                {t("editor.panels.messageAi")}
              </p>
              <div className="flex flex-col gap-1.5 w-full">
                {(
                  [
                    { label: t("editor.chat.summarize"), prompt: t("editor.chat.promptSummarize") },
                    { label: t("editor.chat.keyThemes"), prompt: t("editor.chat.promptKeyThemes") },
                    {
                      label: t("editor.chat.checkObjectives"),
                      prompt: t("editor.chat.promptCheckObjectives"),
                    },
                    {
                      label: t("editor.chat.suggestImprovements"),
                      prompt: t("editor.chat.promptSuggestImprovements"),
                    },
                    {
                      label: t("editor.chat.activityIdeas"),
                      prompt: t("editor.chat.promptActivityIdeas"),
                    },
                  ] as const
                ).map(({ label, prompt }) => (
                  <button
                    key={label}
                    type="button"
                    disabled={busy}
                    onClick={() => void onSend(prompt)}
                    className="w-full text-left px-3 py-2 rounded-[var(--tp-radius-control)] border border-[var(--tp-b-1)] bg-[var(--tp-bg-1)] text-[13px] font-medium text-[var(--tp-t-2)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)] disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((message, msgIdx) => {
            const isActivelyStreaming =
              busy && message.role === "assistant" && msgIdx === messages.length - 1;
            const visibleCitations =
              !isActivelyStreaming && message.citations && message.citations.length > 0
                ? filterCitedSources(message.text, message.citations)
                : [];
            const autoOpenSources = visibleCitations.length > 0 && visibleCitations.length <= 2;
            const sourcesOpen = autoOpenSources || expandedSourcesMsg.has(message.id);

            return (
              <div key={message.id} className="w-full">
                {message.role === "user" ? (
                  <div className="flex justify-end">
                    <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-[var(--tp-accent)] px-3.5 py-2 text-[13px] leading-relaxed text-[#06131c] font-medium whitespace-pre-wrap">
                      {message.text}
                    </div>
                  </div>
                ) : (
                  <div className="w-full space-y-2">
                    <div className="flex items-center gap-1.5">
                      <MessageSquare className="w-3.5 h-3.5 text-[var(--tp-accent)]" />
                      <span className="text-[13px] font-semibold uppercase tracking-wide text-[var(--tp-accent)]">
                        AI
                      </span>
                      {isActivelyStreaming && (
                        <span className="inline-flex items-center gap-1 ml-1">
                          <span className="inline-block w-1.5 h-1.5 rounded-full bg-[var(--tp-t-3)] animate-bounce [animation-delay:0ms]" />
                          <span className="inline-block w-1.5 h-1.5 rounded-full bg-[var(--tp-t-3)] animate-bounce [animation-delay:150ms]" />
                          <span className="inline-block w-1.5 h-1.5 rounded-full bg-[var(--tp-t-3)] animate-bounce [animation-delay:300ms]" />
                        </span>
                      )}
                    </div>

                    {message.text.trim().length > 0 && (
                      <div className="w-full text-[13px] leading-relaxed text-[var(--tp-t-1)]">
                        <AiMarkdown text={message.text} />
                      </div>
                    )}

                    {/* Stop button sits neatly inside the active assistant turn (no duplicate AI header) */}
                    {isActivelyStreaming && streaming && (
                      <div className="pt-0.5">
                        <button
                          type="button"
                          onClick={onStopStreaming}
                          title={t("editor.chat.stopGenerating")}
                          className="inline-flex h-7 items-center gap-1.5 rounded-[var(--tp-radius-control)] border border-[var(--tp-b-2)] bg-[var(--tp-bg-2)] px-2.5 text-[13px] font-medium text-[var(--tp-t-1)] hover:bg-[var(--tp-bg-4)]"
                        >
                          <Square className="w-2.5 h-2.5 fill-current" />
                          {t("editor.chat.stopGenerating")}
                        </button>
                      </div>
                    )}

                    {/* Sources appear ONLY after streaming finishes, and collapse cleanly when > 2 */}
                    {visibleCitations.length > 0 && (
                      <div className="space-y-1.5 pt-0.5">
                        {!autoOpenSources && (
                          <button
                            type="button"
                            aria-expanded={sourcesOpen}
                            onClick={() => toggleSourcesDrawer(message.id)}
                            className="inline-flex h-[28px] items-center gap-1.5 rounded-[var(--tp-radius-control)] border border-[var(--tp-b-1)] bg-[var(--tp-bg-2)] px-2.5 text-[13px] font-medium text-[var(--tp-t-2)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)]"
                          >
                            <BookOpen className="w-3 h-3 text-[var(--tp-accent)]" />
                            <span>
                              {t("editor.chat.sources")} ({visibleCitations.length})
                            </span>
                            <ChevronDown
                              className={`w-3 h-3 text-[var(--tp-t-3)] transition-transform ${
                                sourcesOpen ? "rotate-180" : ""
                              }`}
                            />
                          </button>
                        )}

                        {sourcesOpen &&
                          visibleCitations.map((c, i, visible) => {
                            const key = `${message.id}-${c.source}-${c.page}-${i}`;
                            const isExpanded = openCiteKey === key;
                            const label = citationLabel(c, visible);
                            const pageStr = c.printed_page || String(c.page);
                            const isRescued = Boolean(
                              c.section_label && /\b(?:ai-rescued|ki-gerettet)\b/i.test(c.section_label),
                            );
                            return (
                              <div
                                key={key}
                                className="rounded-[var(--tp-radius-card)] border border-[var(--tp-b-1)] bg-[var(--tp-bg-1)] overflow-hidden"
                              >
                                <div className="px-2.5 py-2 space-y-1.5">
                                  <button
                                    type="button"
                                    aria-expanded={isExpanded}
                                    onClick={() => setOpenCiteKey(isExpanded ? null : key)}
                                    className="flex items-start gap-2 w-full text-left"
                                  >
                                    <BookOpen className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[var(--tp-accent)]" />
                                    <span className="flex-1 min-w-0 truncate text-[13px] font-medium text-[var(--tp-t-1)]">
                                      {label}
                                    </span>
                                    <ChevronDown
                                      className={`w-3.5 h-3.5 mt-0.5 shrink-0 text-[var(--tp-t-3)] transition-transform ${
                                        isExpanded ? "rotate-180" : ""
                                      }`}
                                    />
                                  </button>

                                  <div className="flex items-center gap-1.5 pl-5">
                                    <span className="text-[13px] font-medium text-[var(--tp-t-3)] whitespace-nowrap">
                                      {t("editor.chat.citationPage")} {pageStr}
                                    </span>
                                    {isRescued && (
                                      <span className="rounded-[var(--tp-radius-control)] bg-amber-500/15 px-1.5 py-0.5 text-[13px] font-medium text-amber-300">
                                        {t("editor.chat.aiRescued")}
                                      </span>
                                    )}
                                    <div className="flex-1" />
                                    {onPreviewCitation && (
                                      <button
                                        type="button"
                                        onClick={() => onPreviewCitation(c)}
                                        title={t("editor.panels.previewCitation")}
                                        aria-label={t("editor.panels.previewCitation")}
                                        className="shrink-0 inline-flex h-[28px] w-[28px] items-center justify-center rounded-[var(--tp-radius-control)] border border-[var(--tp-b-2)] bg-[var(--tp-bg-3)] text-[var(--tp-t-2)] hover:bg-[var(--tp-bg-4)] hover:border-[var(--tp-b-3)] hover:text-[var(--tp-t-1)]"
                                      >
                                        <Eye className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                    {onOpenCitation && (
                                      <button
                                        type="button"
                                        onClick={() => onOpenCitation(c)}
                                        title={t("editor.panels.openCitation")}
                                        aria-label={t("editor.panels.openCitation")}
                                        className="shrink-0 inline-flex h-[28px] w-[28px] items-center justify-center rounded-[var(--tp-radius-control)] border border-[var(--tp-b-2)] bg-[var(--tp-bg-3)] text-[var(--tp-t-2)] hover:bg-[var(--tp-bg-4)] hover:border-[var(--tp-b-3)] hover:text-[var(--tp-t-1)]"
                                      >
                                        <ExternalLink className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                    {onInsertCitationMaterial && (
                                      <button
                                        type="button"
                                        onClick={() => onInsertCitationMaterial(c)}
                                        title={t("editor.panels.insertMaterial")}
                                        className="shrink-0 inline-flex h-[28px] items-center gap-1 rounded-[var(--tp-radius-control)] border border-[var(--tp-b-2)] bg-[var(--tp-bg-3)] px-2 text-[13px] font-medium text-[var(--tp-t-1)] hover:bg-[var(--tp-bg-4)] hover:border-[var(--tp-b-3)] whitespace-nowrap"
                                      >
                                        <Plus className="w-3 h-3" />
                                        <span>Material</span>
                                      </button>
                                    )}
                                  </div>
                                </div>
                                {isExpanded && c.section_label && (
                                  <div className="border-t border-[var(--tp-b-1)] bg-[var(--tp-bg-2)] px-2.5 py-1.5 text-[13px] text-[var(--tp-t-2)] leading-snug">
                                    {formatSectionLabel(c.section_label, language)}
                                    {c.printed_page ? ` (PDF ${t("editor.chat.citationPage")} ${c.page})` : ""}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                      </div>
                    )}

                    {message.thinking != null && (
                      <div>
                        <button
                          type="button"
                          aria-expanded={expandedThinking.has(message.id)}
                          onClick={() => onToggleThinkingMessage(message.id)}
                          className="flex items-center gap-1.5 text-[13px] font-medium text-[var(--tp-t-3)] hover:text-[var(--tp-t-1)]"
                        >
                          <Brain className="w-3 h-3" />
                          {expandedThinking.has(message.id)
                            ? t("editor.chat.hideThinking")
                            : t("editor.chat.showThinking")}
                        </button>
                        {expandedThinking.has(message.id) && (
                          <div className="mt-1.5 rounded-[var(--tp-radius-control)] bg-[var(--tp-bg-2)] px-3 py-2 text-[13px] text-[var(--tp-t-3)] leading-relaxed whitespace-pre-wrap max-h-48 overflow-y-auto">
                            {message.thinking}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {/* Only render standalone busy indicator before the assistant message shell exists */}
          {busy && !streamingIntoLastAssistant && (
            <div className="w-full space-y-2">
              <div className="flex items-center gap-1.5">
                <MessageSquare className="w-3.5 h-3.5 text-[var(--tp-accent)]" />
                <span className="text-[13px] font-semibold uppercase tracking-wide text-[var(--tp-accent)]">
                  AI
                </span>
              </div>
              <div className="flex items-center gap-1.5 py-1">
                <span className="inline-block w-2 h-2 rounded-full bg-[var(--tp-t-3)] animate-bounce [animation-delay:0ms]" />
                <span className="inline-block w-2 h-2 rounded-full bg-[var(--tp-t-3)] animate-bounce [animation-delay:150ms]" />
                <span className="inline-block w-2 h-2 rounded-full bg-[var(--tp-t-3)] animate-bounce [animation-delay:300ms]" />
              </div>
            </div>
          )}
        </div>

        {/* Context Budget Popover */}
        {ctxOpen && chatContextBudget && (
          <div
            id={ctxPanelId}
            className="shrink-0 border-t border-[var(--tp-b-1)] bg-[var(--tp-bg-2)] px-3 py-2 space-y-1.5 text-[13px]"
          >
            <div className="flex items-center justify-between text-[var(--tp-t-2)] font-medium">
              <span>Context</span>
              <span className="font-mono tabular-nums">
                {formatTokens(usedTokens)} / {formatTokens(totalTokens)} ({ctxPct}%)
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-[var(--tp-b-2)] overflow-hidden flex">
              {chatContextBudget.usedByLesson > 0 && (
                <div
                  className="h-full bg-blue-400"
                  style={{ width: `${(chatContextBudget.usedByLesson / Math.max(1, totalTokens)) * 100}%` }}
                />
              )}
              {chatContextBudget.usedByHistory > 0 && (
                <div
                  className="h-full bg-amber-400"
                  style={{ width: `${(chatContextBudget.usedByHistory / Math.max(1, totalTokens)) * 100}%` }}
                />
              )}
              {chatContextBudget.usedByRag > 0 && (
                <div
                  className="h-full bg-emerald-400"
                  style={{ width: `${(chatContextBudget.usedByRag / Math.max(1, totalTokens)) * 100}%` }}
                />
              )}
              {chatContextBudget.usedBySystem > 0 && (
                <div
                  className="h-full bg-violet-400"
                  style={{ width: `${(chatContextBudget.usedBySystem / Math.max(1, totalTokens)) * 100}%` }}
                />
              )}
              {chatContextBudget.usedByUser > 0 && (
                <div
                  className="h-full bg-sky-400"
                  style={{ width: `${(chatContextBudget.usedByUser / Math.max(1, totalTokens)) * 100}%` }}
                />
              )}
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[13px] text-[var(--tp-t-3)]">
              <span>{t("editor.chat.contextLesson")}: {formatTokens(chatContextBudget.usedByLesson)}</span>
              <span>{t("editor.chat.contextRag")}: {formatTokens(chatContextBudget.usedByRag)}</span>
              <span>{t("editor.chat.contextHistory")}: {formatTokens(chatContextBudget.usedByHistory)}</span>
            </div>
          </div>
        )}

        {/* Composer: uniform h-[28px] controls and 12px labels */}
        <div className="shrink-0 border-t border-[var(--tp-b-1)] bg-[var(--tp-bg-1)] px-3 py-2.5">
          <div className="rounded-[var(--tp-radius-card)] border border-[var(--tp-b-2)] bg-[var(--tp-bg-2)] px-2.5 pt-2 pb-1.5 space-y-2 focus-within:border-[var(--tp-accent)]">
            <textarea
              value={input}
              aria-label={t("editor.panels.messageAi")}
              onChange={(event) => onInputChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  if (!busy) void onSend();
                }
              }}
              placeholder={t("editor.panels.messageAi")}
              rows={1}
              className="w-full min-h-[24px] max-h-32 resize-none bg-transparent px-0.5 text-[13px] text-[var(--tp-t-1)] placeholder:text-[var(--tp-t-3)] outline-none leading-5"
              style={{ fieldSizing: "content" } as React.CSSProperties}
            />
            <div className="flex items-center justify-between gap-1.5 pt-1.5 border-t border-[var(--tp-b-1)]">
              <div className="flex items-center gap-1 min-w-0">
                <button
                  type="button"
                  onClick={() => {
                    if (modelSupportsThinking) onToggleThinking();
                  }}
                  aria-disabled={!modelSupportsThinking}
                  aria-pressed={modelSupportsThinking && thinkingEnabled}
                  className={`inline-flex h-[28px] items-center gap-1 rounded-[var(--tp-radius-control)] border border-transparent px-2 text-[13px] font-medium whitespace-nowrap ${
                    modelSupportsThinking && thinkingEnabled
                      ? "bg-[color-mix(in_srgb,var(--tp-accent)_16%,transparent)] text-[var(--tp-accent)] hover:bg-[color-mix(in_srgb,var(--tp-accent)_22%,transparent)]"
                      : modelSupportsThinking
                        ? "bg-[var(--tp-bg-3)] text-[var(--tp-t-3)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)]"
                        : "text-[var(--tp-t-3)] opacity-40 cursor-not-allowed"
                  }`}
                >
                  <Brain className="w-3.5 h-3.5 shrink-0" />
                  <span>{t("editor.panels.thinkShort")}</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenDraftGenerator}
                  className="inline-flex h-[28px] items-center gap-1 rounded-[var(--tp-radius-control)] border border-transparent px-2 text-[13px] font-medium whitespace-nowrap text-[var(--tp-t-2)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)]"
                >
                  <Sparkles className="w-3.5 h-3.5 shrink-0 text-[var(--tp-accent)]" />
                  <span>{t("editor.panels.draftShort")}</span>
                </button>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {chatContextBudget && (
                  <button
                    type="button"
                    aria-expanded={ctxOpen}
                    aria-controls={ctxPanelId}
                    onClick={() => setCtxOpen((prev) => !prev)}
                    title={`${formatTokens(usedTokens)} / ${formatTokens(totalTokens)} (${ctxPct}%)`}
                    className="inline-flex h-[28px] items-center justify-center rounded-[var(--tp-radius-control)] border border-[var(--tp-b-2)] bg-[var(--tp-bg-3)] px-2 font-mono text-[13px] font-medium tabular-nums text-[var(--tp-t-2)] hover:bg-[var(--tp-bg-4)]"
                  >
                    {/* Invisible widest label fixes the button width; the live dot + percent stay centred together. */}
                    <span className="grid items-center justify-items-center">
                      <span className="invisible col-start-1 row-start-1 inline-flex items-center gap-1" aria-hidden="true">
                        <span className="inline-block h-2.5 w-2.5 rounded-full shrink-0" />
                        <span>100%</span>
                      </span>
                      <span className="col-start-1 row-start-1 inline-flex items-center gap-1">
                        <span
                          className="inline-block h-2.5 w-2.5 rounded-full shrink-0"
                          style={{
                            background: `conic-gradient(var(--tp-accent) 0 ${ctxPct}%, var(--tp-b-3) ${ctxPct}% 100%)`,
                          }}
                        />
                        <span>{ctxPct}%</span>
                      </span>
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    void onSend();
                  }}
                  disabled={busy || !input.trim()}
                  className="h-[28px] w-[28px] shrink-0 inline-flex items-center justify-center rounded-[var(--tp-radius-control)] bg-[var(--tp-accent)] text-[#06131c] hover:bg-[var(--tp-accent-hover)] disabled:opacity-40 disabled:cursor-not-allowed"
                  title={busy ? t("editor.panels.aiIsResponding") : t("editor.panels.send")}
                >
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
