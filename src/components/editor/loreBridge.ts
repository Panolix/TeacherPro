import { invoke } from "@tauri-apps/api/core";
import type { ScoredChunk } from "../../store";

export interface LoreBridgeStatus {
  available: boolean;
  binaryPath: string | null;
  version: string | null;
  vaultValid: boolean;
  vaultPath: string | null;
  bookCount: number | null;
  error: string | null;
}

export interface LoreBridgeBook {
  slug: string;
  title: string;
  subject: string | null;
  grades: string[];
  pageCount: number | null;
  unitCount: number | null;
  materialType: string | null;
}

export interface LoreBridgeSolution {
  chunkId: string | null;
  pages: string;
  printedPages: string | null;
  text: string;
  verbatim: boolean;
}

export interface LoreBridgeHit {
  chunkId: string;
  bookSlug: string;
  bookTitle: string;
  chapter: string | null;
  section: string | null;
  pages: string;
  spreadPages: string | null;
  printedPages: string | null;
  kind: string;
  exerciseLabel: string | null;
  text: string;
  score: number;
  denseScore: number | null;
  verbatim: boolean;
  hasMedia: boolean;
  mediaSummary: string | null;
  linkedSolution: LoreBridgeSolution | null;
}

export interface LoreBridgeSearchResult {
  query: string;
  mode: string;
  count: number;
  results: LoreBridgeHit[];
  citationRule: string | null;
}

export function getLoreBridgeStatus(params?: {
  loreBin?: string | null;
  vaultDir?: string | null;
}): Promise<LoreBridgeStatus> {
  return invoke<LoreBridgeStatus>("lore_bridge_status", {
    loreBin: params?.loreBin ?? null,
    vaultDir: params?.vaultDir ?? null,
  });
}

export function listLoreBridgeBooks(params: {
  loreBin?: string | null;
  vaultDir: string;
}): Promise<LoreBridgeBook[]> {
  return invoke<LoreBridgeBook[]>("lore_bridge_list_books", {
    loreBin: params.loreBin ?? null,
    vaultDir: params.vaultDir,
  });
}

export function searchLoreBridge(params: {
  loreBin?: string | null;
  vaultDir: string;
  query: string;
  book?: string | null;
  subject?: string | null;
  grade?: number | null;
  kind?: string | null;
  limit?: number;
  hybrid?: boolean;
  rerank?: boolean;
  includeSolutions?: boolean;
}): Promise<LoreBridgeSearchResult> {
  return invoke<LoreBridgeSearchResult>("lore_bridge_search", {
    loreBin: params.loreBin ?? null,
    vaultDir: params.vaultDir,
    query: params.query,
    book: params.book ?? null,
    subject: params.subject ?? null,
    grade: params.grade ?? null,
    kind: params.kind ?? null,
    limit: params.limit ?? 8,
    hybrid: params.hybrid ?? false,
    rerank: params.rerank ?? true,
    includeSolutions: params.includeSolutions ?? true,
  });
}

function firstPositiveInt(raw: string): number {
  const match = raw.match(/\d+/);
  return match ? Math.max(1, Number(match[0])) : 1;
}

/**
 * Convert rich Lore live hits into `ScoredChunk` entries so TeacherPro's
 * existing RAG token budgeter, XML excerpt formatter, and citation chips work
 * seamlessly while carrying chapter, exercise/solution, media, and provenance.
 */
export function loreHitsToScoredChunks(
  hits: LoreBridgeHit[],
  language: "en" | "de" = "en",
): ScoredChunk[] {
  const pagePrefix = language === "de" ? "S." : "p.";
  const mediaLabel = language === "de" ? "Medien" : "Media";
  const solutionLabel = language === "de" ? "Verknüpfte Lösung" : "Linked Solution";
  const rescuedLabel = language === "de" ? "KI-gerettet" : "AI-rescued";
  return hits.map((hit) => {
    const labelParts = [
      hit.chapter,
      hit.section,
      hit.exerciseLabel ? `Ex. ${hit.exerciseLabel}` : null,
      hit.kind !== "explanation" ? hit.kind : null,
      !hit.verbatim ? "AI-rescued" : null,
    ].filter((v): v is string => Boolean(v && v.trim()));

    const extraBlocks: string[] = [];
    if (hit.mediaSummary) {
      extraBlocks.push(`[${mediaLabel}: ${hit.mediaSummary}]`);
    }
    if (hit.linkedSolution) {
      const solPage = hit.linkedSolution.printedPages || hit.linkedSolution.pages;
      extraBlocks.push(
        `[${solutionLabel}${solPage ? ` · ${pagePrefix}${solPage}` : ""}${!hit.linkedSolution.verbatim ? ` · ${rescuedLabel}` : ""}]: ${hit.linkedSolution.text}`,
      );
    }

    const fullText = extraBlocks.length
      ? `${hit.text}\n${extraBlocks.join("\n")}`
      : hit.text;

    return {
      id: `lore:${hit.chunkId}`,
      text: fullText,
      source: hit.bookTitle || hit.bookSlug,
      page: firstPositiveInt(hit.pages),
      subject: "Lore",
      grade: "",
      topic: hit.chapter ?? "",
      score: hit.score,
      dense_score: hit.denseScore ?? undefined,
      printed_page: hit.printedPages ?? hit.spreadPages ?? undefined,
      section_label: labelParts.length ? labelParts.join(" · ") : undefined,
      lore_book_slug: hit.bookSlug,
    };
  });
}

export interface OpenCitationResult {
  path: string;
  kind: "page_image" | "source_file" | "local_file";
}

export function openCitationSource(params: {
  vaultPath?: string | null;
  loreVaultDir?: string | null;
  loreBookSlug?: string | null;
  subject?: string | null;
  grade?: string | null;
  topic?: string | null;
  sourceFile?: string | null;
  page?: number | null;
  preferPageImage?: boolean;
}): Promise<OpenCitationResult> {
  return invoke<OpenCitationResult>("open_citation_source", {
    vaultPath: params.vaultPath ?? null,
    loreVaultDir: params.loreVaultDir ?? null,
    loreBookSlug: params.loreBookSlug ?? null,
    subject: params.subject ?? null,
    grade: params.grade ?? null,
    topic: params.topic ?? null,
    sourceFile: params.sourceFile ?? null,
    page: params.page ?? null,
    preferPageImage: params.preferPageImage ?? true,
  });
}

export interface CitationPreviewMeta {
  path: string;
  kind: "page_image" | "source_file" | "local_file";
  fileName: string;
  mime: string;
  previewType: "pdf" | "image" | "text" | null;
  sizeBytes: number;
}

export function resolveCitationPreviewMeta(params: {
  vaultPath?: string | null;
  loreVaultDir?: string | null;
  loreBookSlug?: string | null;
  subject?: string | null;
  grade?: string | null;
  topic?: string | null;
  sourceFile?: string | null;
  page?: number | null;
  preferPageImage?: boolean;
}): Promise<CitationPreviewMeta> {
  return invoke<CitationPreviewMeta>("resolve_citation_preview_meta", {
    vaultPath: params.vaultPath ?? null,
    loreVaultDir: params.loreVaultDir ?? null,
    loreBookSlug: params.loreBookSlug ?? null,
    subject: params.subject ?? null,
    grade: params.grade ?? null,
    topic: params.topic ?? null,
    sourceFile: params.sourceFile ?? null,
    page: params.page ?? null,
    preferPageImage: params.preferPageImage ?? true,
  });
}

export function readCitationPreviewBytes(params: {
  vaultPath?: string | null;
  loreVaultDir?: string | null;
  loreBookSlug?: string | null;
  subject?: string | null;
  grade?: string | null;
  topic?: string | null;
  sourceFile?: string | null;
  page?: number | null;
  preferPageImage?: boolean;
}): Promise<ArrayBuffer> {
  return invoke<ArrayBuffer>("read_citation_preview_bytes", {
    vaultPath: params.vaultPath ?? null,
    loreVaultDir: params.loreVaultDir ?? null,
    loreBookSlug: params.loreBookSlug ?? null,
    subject: params.subject ?? null,
    grade: params.grade ?? null,
    topic: params.topic ?? null,
    sourceFile: params.sourceFile ?? null,
    page: params.page ?? null,
    preferPageImage: params.preferPageImage ?? true,
  });
}
