import type { JSONContent } from "@tiptap/react";
import type { ChatContextBudget, ScoredChunk } from "../../store";
import type { AiChatMessage } from "./AiChatPanel";

export const CHARS_PER_TOKEN_ESTIMATE = 3.5;
export const MAX_LESSON_CONTEXT_CHARS = 500_000;

export const REWRITE_TONE_INSTRUCTIONS: Record<string, string> = {
  improve: "Improve clarity, flow, and vocabulary while keeping the original meaning.",
  formal: "Rewrite in a formal, professional tone. Use precise language and proper structure.",
  casual: "Rewrite in a casual, conversational tone. Make it sound natural and approachable.",
  simple: "Rewrite in plain, simple language. Use short sentences and everyday words so anyone can understand.",
  engaging: "Rewrite in an engaging, energetic tone. Make it lively, vivid, and interesting.",
  concise: "Rewrite more concisely. Remove unnecessary words and filler while keeping the full meaning.",
};

/** Estimate token count using a conservative character-to-token ratio. */
export function estimateTokens(str: string): number {
  return Math.ceil(str.length / CHARS_PER_TOKEN_ESTIMATE);
}

/** Escape XML attribute special characters for prompt delimiters. */
export function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

const GERMAN_SECTION_TOKENS: Record<string, string> = {
  "ai-rescued": "KI-gerettet",
  "ki-gerettet": "KI-gerettet",
  exercise: "Aufgabe",
  solution: "Lösung",
  explanation: "Erklärung",
  media: "Medium",
};

/**
 * Localize canonical Lore section-label tokens for display in the active
 * language (e.g. `Kapitel 3 · Ex. 1.2 · exercise · AI-rescued` →
 * `Kapitel 3 · Aufg. 1.2 · Aufgabe · KI-gerettet`). Chapter/section names are
 * left untouched so English book titles are not translated mid-label.
 */
export function formatSectionLabel(sectionLabel: string, language: "en" | "de"): string {
  if (language !== "de") return sectionLabel;
  return sectionLabel
    .split(" · ")
    .map((segment) => {
      const trimmed = segment.trim();
      const exerciseMatch = trimmed.match(/^ex(?:\.|\s)\s*(.+)$/i);
      if (exerciseMatch) return `Aufg. ${exerciseMatch[1]}`;
      return GERMAN_SECTION_TOKENS[trimmed.toLowerCase()] ?? segment;
    })
    .join(" · ");
}

/** Neutralize embedded `<excerpt>` tags in retrieved PDF chunks. */
export function sanitizeExcerptText(value: string): string {
  return value.replace(/<\/?excerpt\b[^>]*>/gi, "[excerpt]");
}

/** Build the rewrite or translate instruction prompt wrapping `sourceText`. */
export function buildSelectionTransformPrompt(
  mode: "rewrite" | "translate",
  sourceText: string,
  tone: string,
  targetLanguage: string,
): string {
  const instruction =
    mode === "rewrite"
      ? [
          "You are a writing assistant. Your task is to REWRITE the text below.",
          "You MUST change the wording — do NOT return the same text.",
          REWRITE_TONE_INSTRUCTIONS[tone] ?? REWRITE_TONE_INSTRUCTIONS.improve,
          "Keep the same general length unless instructed to shorten.",
          "Return ONLY the rewritten text, nothing else — no labels, no quotes, no markdown.",
        ].join("\n")
      : [
          `You are a translator. Translate the text below into clear, natural ${targetLanguage}.`,
          "Return ONLY the translated text, nothing else — no labels, no quotes, no markdown.",
        ].join("\n");

  return `${instruction}\n\n${sourceText}`;
}

/** Convert TipTap JSON content recursively into structured markdown-like plain text. */
export function tipTapNodeToText(node: JSONContent, depth = 0): string {
  const indent = "  ".repeat(depth);
  switch (node.type) {
    case "heading": {
      const level = typeof node.attrs?.level === "number" ? node.attrs.level : 1;
      const prefix = "#".repeat(level) + " ";
      const text = (node.content ?? []).map((n) => tipTapNodeToText(n, 0)).join("").trim();
      return text ? `${prefix}${text}\n` : "";
    }
    case "paragraph": {
      const text = (node.content ?? []).map((n) => tipTapNodeToText(n, 0)).join("").trim();
      return text ? `${text}\n` : "\n";
    }
    case "bulletList":
    case "orderedList":
      return (node.content ?? []).map((n) => tipTapNodeToText(n, depth)).join("");
    case "listItem": {
      const text = (node.content ?? []).map((n) => tipTapNodeToText(n, 0)).join("").trim();
      return text ? `${indent}- ${text}\n` : "";
    }
    case "table":
      return (node.content ?? []).map((n) => tipTapNodeToText(n, depth)).join("") + "\n";
    case "tableRow": {
      const cells = (node.content ?? []).map((n) =>
        (n.content ?? []).map((c) => tipTapNodeToText(c, 0)).join("").replace(/\n/g, " ").trim(),
      );
      return `| ${cells.join(" | ")} |\n`;
    }
    case "text":
      return node.text ?? "";
    case "hardBreak":
      return "\n";
    case "doc":
      return (node.content ?? []).map((n) => tipTapNodeToText(n, depth)).join("\n");
    default:
      if (node.content) {
        return node.content.map((n) => tipTapNodeToText(n, depth)).join("");
      }
      return node.text ?? "";
  }
}

/** Serialize and truncate TipTap document JSON to stay inside the token budget. */
export function formatLessonContextText(docJson: JSONContent, maxChars = 10000): string {
  const structured = tipTapNodeToText(docJson).trim();
  const safeMaxChars = Math.max(
    1000,
    Math.min(MAX_LESSON_CONTEXT_CHARS, Math.floor(maxChars)),
  );
  const body =
    structured.length <= safeMaxChars
      ? structured
      : `${structured.slice(0, safeMaxChars)}\n\n[Content truncated at ${safeMaxChars} characters]`;

  return body || "(no body content yet)";
}

/** Take as many recent chat messages as fit both count and token limits. */
export function selectBoundedHistoryMessages(
  messages: AiChatMessage[],
  historyLimit: number,
  maxHistoryTokens: number,
): { messages: AiChatMessage[]; tokens: number } {
  const candidates = messages.slice(-historyLimit);
  const recentMessages: AiChatMessage[] = [];
  let historyTokens = 0;

  for (let i = candidates.length - 1; i >= 0; i -= 1) {
    const message = candidates[i];
    const messageTokens = estimateTokens(message.text);
    if (historyTokens + messageTokens > maxHistoryTokens) {
      break;
    }
    recentMessages.unshift(message);
    historyTokens += messageTokens;
  }

  return { messages: recentMessages, tokens: historyTokens };
}

/** Format retrieved subject-DB chunks into XML excerpt blocks within a token budget. */
export function formatRagExcerpts(
  results: ScoredChunk[],
  ragScopeLabel: string,
  ragTokenBudget: number,
  language: "en" | "de" = "en",
): { ragContext: string; includedResults: ScoredChunk[]; ragTokens: number } {
  const includedResults: ScoredChunk[] = [];
  const maxTokens = Math.max(0, Math.floor(ragTokenBudget));
  const pagePrefix = language === "de" ? "S." : "p.";
  let ragContext = "";
  const buildContext = (rows: ScoredChunk[]) => {
    const parts = rows.map((r) => {
      const source = citationLabel(r, rows);
      const displayPage = r.printed_page || String(r.page);
      const printedAttr = r.printed_page ? ` printed_page="${escapeXmlAttr(r.printed_page)}"` : "";
      const sectionLabel = r.section_label
        ? formatSectionLabel(r.section_label, language)
        : undefined;
      const sectionAttr = sectionLabel ? ` section="${escapeXmlAttr(sectionLabel)}"` : "";
      const sectionSuffix = sectionLabel ? ` · ${sectionLabel}` : "";
      return `\n<excerpt source="${escapeXmlAttr(source)}" page="${r.page}"${printedAttr}${sectionAttr} subject="${escapeXmlAttr(r.subject)}" grade="${escapeXmlAttr(r.grade)}" topic="${escapeXmlAttr(r.topic)}">\n[${source}, ${pagePrefix}${displayPage}${sectionSuffix}]\n${sanitizeExcerptText(r.text)}\n</excerpt>`;
    });
    return `\n<knowledge_base status="found" matches="${parts.length}" scope="${escapeXmlAttr(ragScopeLabel)}">${parts.join("")}\n</knowledge_base>`;
  };

  for (const r of results) {
    // A second source can qualify an earlier label; budget the final labels.
    const candidateContext = buildContext([...includedResults, r]);
    if (estimateTokens(candidateContext) > maxTokens) {
      // A shorter, lower-ranked excerpt may still fit intact.
      continue;
    }
    ragContext = candidateContext;
    includedResults.push(r);
  }

  return {
    ragContext,
    includedResults,
    ragTokens: estimateTokens(ragContext),
  };
}

/** Compute output reservation and prompt token budget for a chat request. */
export function computeChatPromptBudget(
  modelNumCtx: number,
  thinkingRequested: boolean,
  supportsThinking: boolean,
): { thinkMode: boolean; effectiveNumPredict: number; promptBudget: number } {
  const thinkMode = thinkingRequested && supportsThinking;
  const desiredNumPredict = thinkMode ? 8192 : 4096;
  const effectiveNumPredict = Math.max(
    512,
    Math.min(desiredNumPredict, 8192, Math.floor(modelNumCtx * 0.4)),
  );
  const promptBudget = Math.max(1024, modelNumCtx - effectiveNumPredict - 256);
  return { thinkMode, effectiveNumPredict, promptBudget };
}

export type RetrievalState = "none" | "found" | "no_matches" | "failed" | "insufficient_context";

/** Build a retrieval XML envelope matching the RAG lookup status. */
export function buildRetrievalBlock(
  ragState: RetrievalState,
  ragScopeLabel: string,
  ragContext: string,
): string {
  if (ragState === "found") return ragContext;
  if (ragState === "insufficient_context") {
    return `\n<knowledge_base status="insufficient_context" scope="${escapeXmlAttr(ragScopeLabel)}" />`;
  }
  if (ragState === "no_matches") {
    return `\n<knowledge_base status="no_matches" scope="${escapeXmlAttr(ragScopeLabel)}" />`;
  }
  if (ragState === "failed") {
    return `\n<knowledge_base status="search_failed" scope="${escapeXmlAttr(ragScopeLabel)}" />`;
  }
  return "";
}

export interface RagCitation {
  source: string;
  page: number;
  printed_page?: string;
  section_label?: string;
  subject?: string;
  grade?: string;
  topic?: string;
  lore_book_slug?: string;
}

export function citationLabel(c: RagCitation, citations: RagCitation[]): string {
  const ambiguous = citations.some(other => other.source === c.source && other.page === c.page &&
    (other.grade !== c.grade || other.topic !== c.topic || other.subject !== c.subject));
  if (!ambiguous) return c.source;
  const crossSubject = citations.some(other => other.subject !== c.subject && other.source === c.source && other.page === c.page);
  return [crossSubject && c.subject, c.grade, c.topic, c.source].filter(Boolean).join("/");
}

/** Escape literal text for use inside a RegExp. */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Prefer the citations the answer actually references inline (e.g.
 * `[Arbeitsblatt3.2.pdf, p.2]` or German `[Arbeitsblatt3.2.pdf, S. 2]`).
 * Falls back to every retrieved source when the model did not cite inline, so
 * sources are never hidden entirely.
 */
export function filterCitedSources(
  answerText: string,
  citations: RagCitation[],
): RagCitation[] {
  if (!answerText || citations.length === 0) return citations;
  const cited = citations.filter((c) => {
    const pages = c.printed_page ? [String(c.page), c.printed_page] : [String(c.page)];
    return [c.source, citationLabel(c, citations)].some(label =>
      pages.some(p =>
        new RegExp(`\\[\\s*${escapeRegExp(label)}\\s*,\\s*(?:p|s)\\.?\\s*${escapeRegExp(p)}\\b`, "i").test(answerText),
      ),
    );
  });
  return cited.length > 0 ? cited : citations;
}

/** Keep the hierarchy for same-name sources, without retaining chunk text. */
export function dedupeRagCitations(
  ragResults: ScoredChunk[],
): RagCitation[] {
  return Array.from(
    new Map(
      ragResults.map((r) => [
        `${r.subject}\u0000${r.grade}\u0000${r.topic}\u0000${r.source}\u0000${r.page}`,
        {
          source: r.source,
          page: r.page,
          printed_page: r.printed_page,
          section_label: r.section_label,
          subject: r.subject,
          grade: r.grade,
          topic: r.topic,
          lore_book_slug: r.lore_book_slug,
        },
      ]),
    ).values(),
  );
}

/** Build the status bar's `ChatContextBudget` payload safely clamped at zero free tokens. */
export function createChatContextBudget(params: {
  modelNumCtx: number;
  usedByLesson: number;
  usedByHistory: number;
  usedByRag: number;
  usedBySystem: number;
  usedByUser: number;
  reservedOutput: number;
  promptTokensTotal: number;
}): ChatContextBudget {
  return {
    totalTokens: params.modelNumCtx,
    usedByLesson: params.usedByLesson,
    usedByHistory: params.usedByHistory,
    usedByRag: params.usedByRag,
    usedBySystem: params.usedBySystem,
    usedByUser: params.usedByUser,
    freeTokens: Math.max(0, params.modelNumCtx - params.promptTokensTotal - params.reservedOutput),
  };
}
