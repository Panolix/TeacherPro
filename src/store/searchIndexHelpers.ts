import { join } from "@tauri-apps/api/path";
import { readTextFile } from "@tauri-apps/plugin-fs";
import { metadataText } from "./lessonHelpers";
import type { LessonData, MaterialEntry } from "./types";

export function collectTipTapText(node: unknown, chunks: string[]): void {
  if (!node || typeof node !== "object") {
    return;
  }
  if (Array.isArray(node)) {
    for (const child of node) {
      collectTipTapText(child, chunks);
    }
    return;
  }

  const candidate = node as { text?: unknown; content?: unknown };
  if (typeof candidate.text === "string" && candidate.text.trim()) {
    chunks.push(candidate.text.trim());
  }

  if (Array.isArray(candidate.content)) {
    for (const child of candidate.content) {
      collectTipTapText(child, chunks);
    }
  }
}

export function buildLessonSearchText(rawLesson: unknown): string {
  const chunks: string[] = [];

  if (rawLesson && typeof rawLesson === "object") {
    const lesson = rawLesson as {
      metadata?: {
        subject?: unknown;
        plannedFor?: unknown;
        className?: unknown;
        period?: unknown;
        room?: unknown;
        topic?: unknown;
      };
      notes?: unknown;
      content?: unknown;
    };

    const metadata = lesson.metadata;
    if (metadata) {
      for (const value of [
        metadata.topic,
        metadata.className,
        metadata.period,
        metadata.room,
        metadata.subject,
        metadata.plannedFor,
      ]) {
        if (typeof value === "string" && value.trim()) {
          chunks.push(value.trim());
        }
      }
    }

    if (typeof lesson.notes === "string" && lesson.notes.trim()) {
      chunks.push(lesson.notes.trim());
    }

    collectTipTapText(lesson.content ?? lesson, chunks);
  }

  return chunks.join(" ").toLowerCase();
}

export function buildMindmapSearchText(rawMindmap: unknown): string {
  if (!rawMindmap || typeof rawMindmap !== "object") {
    return "";
  }

  const chunks: string[] = [];
  const mindmap = rawMindmap as {
    nodes?: Array<{ data?: { label?: unknown; materialPath?: unknown; fileName?: unknown } }>;
    edges?: Array<{ label?: unknown }>;
  };

  for (const node of mindmap.nodes || []) {
    const label = node?.data?.label;
    if (typeof label === "string" && label.trim()) {
      chunks.push(label.trim());
    }

    const materialPath = node?.data?.materialPath;
    if (typeof materialPath === "string" && materialPath.trim()) {
      chunks.push(materialPath.trim());
    }

    const fileName = node?.data?.fileName;
    if (typeof fileName === "string" && fileName.trim()) {
      chunks.push(fileName.trim());
    }
  }

  for (const edge of mindmap.edges || []) {
    if (typeof edge?.label === "string" && edge.label.trim()) {
      chunks.push(edge.label.trim());
    }
  }

  return chunks.join(" ").toLowerCase();
}

const READ_CONCURRENCY = 8;

function collectJsonFiles(entries: MaterialEntry[], out: MaterialEntry[] = []): MaterialEntry[] {
  for (const entry of entries) {
    if (entry.isDirectory) {
      collectJsonFiles(entry.children, out);
    } else if (entry.name?.toLowerCase().endsWith(".json")) {
      out.push(entry);
    }
  }
  return out;
}

/** Run async work over items with a fixed concurrency cap (avoids EMFILE on large vaults). */
async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const runners = Array.from(
    { length: Math.min(Math.max(1, limit), items.length) },
    async () => {
      while (nextIndex < items.length) {
        const index = nextIndex;
        nextIndex += 1;
        results[index] = await worker(items[index], index);
      }
    },
  );
  await Promise.all(runners);
  return results;
}

async function buildJsonSearchIndex(
  vaultPath: string,
  folderName: "Lesson Plans" | "Mindmaps",
  tree: MaterialEntry[],
  extractText: (raw: unknown) => string,
): Promise<Record<string, string>> {
  const rootFolder = await join(vaultPath, folderName);
  const result: Record<string, string> = {};
  const files = collectJsonFiles(tree);

  await mapWithConcurrency(files, READ_CONCURRENCY, async (entry) => {
    const filePath = await join(
      rootFolder,
      ...entry.relativePath.split("/").filter(Boolean),
    );
    try {
      const text = await readTextFile(filePath);
      result[entry.relativePath] = extractText(JSON.parse(text));
    } catch {
      result[entry.relativePath] = "";
    }
  });
  return result;
}

export function buildLessonSearchIndex(
  vaultPath: string,
  lessonTree: MaterialEntry[],
): Promise<Record<string, string>> {
  return buildJsonSearchIndex(vaultPath, "Lesson Plans", lessonTree, buildLessonSearchText);
}

export function buildMindmapSearchIndex(
  vaultPath: string,
  mindmapTree: MaterialEntry[],
): Promise<Record<string, string>> {
  return buildJsonSearchIndex(vaultPath, "Mindmaps", mindmapTree, buildMindmapSearchText);
}

export async function buildLessonIndices(
  vaultPath: string,
  lessonTree: MaterialEntry[],
): Promise<{
  searchIndex: Record<string, string>;
  subjects: Record<string, string>;
  classNames: Record<string, string>;
  periods: Record<string, string>;
  rooms: Record<string, string>;
  topics: Record<string, string>;
  plannedDates: Record<string, string | null>;
  calendarOrders: Record<string, number>;
}> {
  const lessonPlansFolder = await join(vaultPath, "Lesson Plans");
  const searchIndex: Record<string, string> = {};
  const subjects: Record<string, string> = {};
  const classNames: Record<string, string> = {};
  const periods: Record<string, string> = {};
  const rooms: Record<string, string> = {};
  const topics: Record<string, string> = {};
  const plannedDates: Record<string, string | null> = {};
  const calendarOrders: Record<string, number> = {};
  const files = collectJsonFiles(lessonTree);

  // One read + parse per lesson feeds both the search index and the metadata
  // indexes instead of reading every lesson JSON twice concurrently.
  await mapWithConcurrency(files, READ_CONCURRENCY, async (entry) => {
    const filePath = await join(
      lessonPlansFolder,
      ...entry.relativePath.split("/").filter(Boolean),
    );
    try {
      const text = await readTextFile(filePath);
      const parsed = JSON.parse(text) as {
        metadata?: {
          subject?: unknown;
          className?: unknown;
          period?: unknown;
          room?: unknown;
          topic?: unknown;
          plannedFor?: unknown;
          calendarOrder?: unknown;
        };
      };
      searchIndex[entry.relativePath] = buildLessonSearchText(parsed);
      subjects[entry.relativePath] = metadataText(parsed?.metadata?.subject);
      classNames[entry.relativePath] = metadataText(parsed?.metadata?.className);
      periods[entry.relativePath] = metadataText(parsed?.metadata?.period);
      rooms[entry.relativePath] = metadataText(parsed?.metadata?.room);
      topics[entry.relativePath] = metadataText(parsed?.metadata?.topic);
      plannedDates[entry.relativePath] =
        typeof parsed?.metadata?.plannedFor === "string" &&
        parsed.metadata.plannedFor.trim()
          ? parsed.metadata.plannedFor
          : null;
      if (
        typeof parsed?.metadata?.calendarOrder === "number" &&
        Number.isFinite(parsed.metadata.calendarOrder)
      ) {
        calendarOrders[entry.relativePath] = parsed.metadata.calendarOrder;
      }
    } catch {
      searchIndex[entry.relativePath] = "";
      subjects[entry.relativePath] = "";
      classNames[entry.relativePath] = "";
      periods[entry.relativePath] = "";
      rooms[entry.relativePath] = "";
      topics[entry.relativePath] = "";
      plannedDates[entry.relativePath] = null;
    }
  });

  return {
    searchIndex,
    subjects,
    classNames,
    periods,
    rooms,
    topics,
    plannedDates,
    calendarOrders,
  };
}

export async function buildLessonMetadataIndex(
  vaultPath: string,
  lessonTree: MaterialEntry[],
): Promise<{
  subjects: Record<string, string>;
  classNames: Record<string, string>;
  periods: Record<string, string>;
  rooms: Record<string, string>;
  topics: Record<string, string>;
  plannedDates: Record<string, string | null>;
  calendarOrders: Record<string, number>;
}> {
  const { searchIndex: _searchIndex, ...metadata } = await buildLessonIndices(
    vaultPath,
    lessonTree,
  );
  return metadata;
}

let searchIndexBuildVersion = 0;

export interface LessonSearchIndexPatch {
  searchText: string;
  subject: string;
  className: string;
  period: string;
  room: string;
  topic: string;
  plannedFor: string | null;
  calendarOrder: number | undefined;
}

interface BuiltLessonIndices {
  searchIndex: Record<string, string>;
  subjects: Record<string, string>;
  classNames: Record<string, string>;
  periods: Record<string, string>;
  rooms: Record<string, string>;
  topics: Record<string, string>;
  plannedDates: Record<string, string | null>;
  calendarOrders: Record<string, number>;
}

interface ActiveSearchIndexBuild {
  version: number;
  pendingLessons: Map<string, LessonSearchIndexPatch>;
  pendingMindmaps: Map<string, string>;
}

let activeSearchIndexBuild: ActiveSearchIndexBuild | null = null;

export function getSearchIndexBuildVersion(): number {
  return searchIndexBuildVersion;
}

/** Invalidate every active full build (used when switching vaults). */
export function bumpSearchIndexBuildVersion(): number {
  searchIndexBuildVersion += 1;
  activeSearchIndexBuild = null;
  return searchIndexBuildVersion;
}

/** Start a full vault index rebuild. Any older full build is superseded. */
export function beginSearchIndexBuild(): number {
  const version = bumpSearchIndexBuildVersion();
  activeSearchIndexBuild = {
    version,
    pendingLessons: new Map(),
    pendingMindmaps: new Map(),
  };
  return version;
}

export function isSearchIndexBuildCurrent(version: number): boolean {
  return activeSearchIndexBuild?.version === version;
}

/**
 * Apply per-document saves that landed while the full build was running so
 * the completed index contains both every scanned file and the newest saved
 * documents. Returns null when a newer full build superseded this one.
 */
export function finalizeSearchIndexBuild(
  version: number,
  lessonIndices: BuiltLessonIndices,
  mindmapIndex: Record<string, string>,
): { lessonIndices: BuiltLessonIndices; mindmapIndex: Record<string, string> } | null {
  const active = activeSearchIndexBuild;
  if (!active || active.version !== version) {
    return null;
  }

  for (const [relativePath, patch] of active.pendingLessons) {
    lessonIndices.searchIndex[relativePath] = patch.searchText;
    lessonIndices.subjects[relativePath] = patch.subject;
    lessonIndices.classNames[relativePath] = patch.className;
    lessonIndices.periods[relativePath] = patch.period;
    lessonIndices.rooms[relativePath] = patch.room;
    lessonIndices.topics[relativePath] = patch.topic;
    lessonIndices.plannedDates[relativePath] = patch.plannedFor;
    if (patch.calendarOrder === undefined) {
      delete lessonIndices.calendarOrders[relativePath];
    } else {
      lessonIndices.calendarOrders[relativePath] = patch.calendarOrder;
    }
  }
  for (const [relativePath, searchText] of active.pendingMindmaps) {
    mindmapIndex[relativePath] = searchText;
  }

  activeSearchIndexBuild = null;
  return { lessonIndices, mindmapIndex };
}

/** Stop a build that failed without leaving stale pending-update state. */
export function abortSearchIndexBuild(version: number): boolean {
  if (activeSearchIndexBuild?.version !== version) {
    return false;
  }
  activeSearchIndexBuild = null;
  return true;
}

export function buildLessonSearchIndexPatch(lesson: LessonData): LessonSearchIndexPatch {
  const metadata = lesson.metadata;
  const plannedFor =
    typeof metadata?.plannedFor === "string" && metadata.plannedFor.trim()
      ? metadata.plannedFor
      : null;
  const rawCalendarOrder = metadata?.calendarOrder;
  return {
    searchText: buildLessonSearchText(lesson),
    subject: metadataText(metadata?.subject),
    className: metadataText(metadata?.className),
    period: metadataText(metadata?.period),
    room: metadataText(metadata?.room),
    topic: metadataText(metadata?.topic),
    plannedFor,
    calendarOrder:
      typeof rawCalendarOrder === "number" && Number.isFinite(rawCalendarOrder)
        ? rawCalendarOrder
        : undefined,
  };
}

export function recordPendingLessonSearchIndexUpdate(
  relativePath: string,
  patch: LessonSearchIndexPatch,
): void {
  if (!relativePath || !activeSearchIndexBuild) {
    return;
  }
  activeSearchIndexBuild.pendingLessons.set(relativePath, patch);
}

export function recordPendingMindmapSearchIndexUpdate(
  relativePath: string,
  searchText: string,
): void {
  if (!relativePath || !activeSearchIndexBuild) {
    return;
  }
  activeSearchIndexBuild.pendingMindmaps.set(relativePath, searchText);
}
