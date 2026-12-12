import { join } from "@tauri-apps/api/path";
import { readTextFile } from "@tauri-apps/plugin-fs";
import { metadataText } from "./lessonHelpers";
import type { MaterialEntry } from "./types";

export function collectTipTapText(node: unknown, chunks: string[]): void {
  if (!node || typeof node !== "object") {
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

async function buildJsonSearchIndex(
  vaultPath: string,
  folderName: "Lesson Plans" | "Mindmaps",
  tree: MaterialEntry[],
  extractText: (raw: unknown) => string,
): Promise<Record<string, string>> {
  const rootFolder = await join(vaultPath, folderName);
  const result: Record<string, string> = {};

  const walk = async (entries: MaterialEntry[]) => {
    await Promise.all(
      entries.map(async (entry) => {
        if (entry.isDirectory) {
          await walk(entry.children);
          return;
        }
        if (!entry.name?.toLowerCase().endsWith(".json")) {
          return;
        }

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
      }),
    );
  };

  await walk(tree);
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
  const lessonPlansFolder = await join(vaultPath, "Lesson Plans");
  const subjects: Record<string, string> = {};
  const classNames: Record<string, string> = {};
  const periods: Record<string, string> = {};
  const rooms: Record<string, string> = {};
  const topics: Record<string, string> = {};
  const plannedDates: Record<string, string | null> = {};
  const calendarOrders: Record<string, number> = {};

  const walk = async (entries: MaterialEntry[]) => {
    await Promise.all(entries.map(async (entry) => {
      if (entry.isDirectory) {
        await walk(entry.children);
        return;
      }
      if (!entry.name?.toLowerCase().endsWith(".json")) return;
      const filePath = await join(lessonPlansFolder, entry.relativePath);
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
        subjects[entry.relativePath] = "";
        classNames[entry.relativePath] = "";
        periods[entry.relativePath] = "";
        rooms[entry.relativePath] = "";
        topics[entry.relativePath] = "";
        plannedDates[entry.relativePath] = null;
      }
    }));
  };

  await walk(lessonTree);
  return { subjects, classNames, periods, rooms, topics, plannedDates, calendarOrders };
}

let searchIndexBuildVersion = 0;

export function getSearchIndexBuildVersion(): number {
  return searchIndexBuildVersion;
}

export function bumpSearchIndexBuildVersion(): number {
  searchIndexBuildVersion += 1;
  return searchIndexBuildVersion;
}
