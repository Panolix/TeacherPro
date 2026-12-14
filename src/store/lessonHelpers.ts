import { duplicateLessonData, LessonIdentityRegistry } from "../utils/lessonIdentity";
import type { LessonData, LessonMetadata, RecentItem, SubjectConfig } from "./types";

export const lessonIdentityRegistry = new LessonIdentityRegistry();

export function duplicateLessonText(sourceText: string): string {
  try {
    const lesson = JSON.parse(sourceText) as LessonData;
    if (lesson?.metadata && typeof lesson.metadata === "object") {
      return JSON.stringify(duplicateLessonData(lesson), null, 2);
    }
  } catch {
    // Preserve legacy/non-standard files instead of damaging their content.
  }
  return sourceText;
}

/**
 * Keeps recent-entry paths valid when a lesson/mindmap file or folder moves.
 * Folder renames remap every entry below the renamed prefix.
 */
export function remapRecentPaths(
  recents: RecentItem[],
  type: RecentItem["type"],
  oldRelativePath: string,
  newRelativePath: string,
): RecentItem[] {
  const oldPrefix = `${oldRelativePath}/`;
  return recents.map((recent) => {
    if (recent.type !== type) return recent;
    if (recent.relativePath === oldRelativePath) {
      return { ...recent, relativePath: newRelativePath };
    }
    if (recent.relativePath.startsWith(oldPrefix)) {
      return {
        ...recent,
        relativePath: `${newRelativePath}/${recent.relativePath.slice(oldPrefix.length)}`,
      };
    }
    return recent;
  });
}

/** Drop recent entries for a deleted file or folder (and anything below it). */
export function removeRecentPaths(
  recents: RecentItem[],
  type: RecentItem["type"],
  removedRelativePath: string,
): RecentItem[] {
  const prefix = `${removedRelativePath}/`;
  return recents.filter(
    (recent) =>
      recent.type !== type ||
      (recent.relativePath !== removedRelativePath &&
        !recent.relativePath.startsWith(prefix)),
  );
}

export function persistRecents(recents: RecentItem[]): void {
  try {
    localStorage.setItem("tp-recents", JSON.stringify(recents));
  } catch {
    // Recent entries are a convenience; storage failures are non-fatal.
  }
}

export function createPlannedForIso(plannedDate: Date): string {
  const localNoon = new Date(
    plannedDate.getFullYear(),
    plannedDate.getMonth(),
    plannedDate.getDate(),
    12,
    0,
    0,
    0,
  );
  return localNoon.toISOString();
}

export function metadataText(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

/**
 * Normalizes lesson metadata on load. Missing fields fall back to empty
 * strings so the editor header always has a stable, editable value.
 */
export function normalizeLessonMetadata(
  rawMetadata: Partial<LessonMetadata> | undefined,
  options: {
    subjectFallback?: string;
    plannedForFallback?: string | null;
  } = {},
): LessonMetadata {
  return {
    createdAt:
      typeof rawMetadata?.createdAt === "string" && rawMetadata.createdAt.trim()
        ? rawMetadata.createdAt
        : new Date().toISOString(),
    plannedFor:
      typeof rawMetadata?.plannedFor === "string" && rawMetadata.plannedFor.trim()
        ? rawMetadata.plannedFor
        : options.plannedForFallback ?? null,
    subject:
      typeof rawMetadata?.subject === "string" && rawMetadata.subject.trim()
        ? rawMetadata.subject
        : options.subjectFallback ?? "",
    className: metadataText(rawMetadata?.className),
    period: metadataText(rawMetadata?.period),
    room: metadataText(rawMetadata?.room),
    topic: metadataText(rawMetadata?.topic),
    calendarOrder:
      typeof rawMetadata?.calendarOrder === "number" &&
      Number.isFinite(rawMetadata.calendarOrder)
        ? rawMetadata.calendarOrder
        : undefined,
  };
}

/**
 * Removes legacy default H2 headings (`Neue Stunde` / `New Lesson Plan`) when
 * they appear as the first non-empty block in an older lesson file.
 */
export function stripLegacyLessonHeading<T>(content: T): T {
  if (!content || typeof content !== "object") return content;
  const doc = content as { type?: unknown; content?: unknown };
  if (doc.type !== "doc" || !Array.isArray(doc.content)) return content;

  let headingIndex = 0;
  while (headingIndex < doc.content.length) {
    const node = doc.content[headingIndex] as
      | { type?: unknown; content?: unknown }
      | undefined;
    const isEmptyParagraph =
      node?.type === "paragraph" &&
      (!Array.isArray(node.content) || node.content.length === 0);
    if (!isEmptyParagraph) break;
    headingIndex += 1;
  }

  const first = doc.content[headingIndex] as
    | { type?: unknown; attrs?: { level?: unknown }; content?: unknown }
    | undefined;
  if (!first || first.type !== "heading" || first.attrs?.level !== 2) {
    return content;
  }

  const text = Array.isArray(first.content)
    ? first.content
        .map((node) => {
          const candidate = node as { text?: unknown };
          return typeof candidate?.text === "string" ? candidate.text : "";
        })
        .join("")
        .trim()
    : "";

  if (text !== "Neue Stunde" && text !== "New Lesson Plan") {
    return content;
  }

  const rest = [
    ...doc.content.slice(0, headingIndex),
    ...doc.content.slice(headingIndex + 1),
  ];
  return {
    ...doc,
    content: rest.length > 0 ? rest : [{ type: "paragraph" }],
  } as unknown as T;
}

export function subjectToLessonFileToken(subject: string): string {
  return subject.trim().replace(/[^a-zA-Z0-9\-_ ]/g, "").replace(/\s+/g, "-");
}

export function fallbackSubjectFromLessonFileName(fileName: string, subjects: SubjectConfig[]): string {
  const baseName = fileName.split("/").pop() || fileName;
  const stem = baseName.replace(/\.json$/i, "");
  const match = stem.match(/^\d{4}-\d{2}-\d{2}-(.+)$/);
  if (!match) {
    return "";
  }

  const token = match[1].trim();
  if (!token || /^\d+$/.test(token)) {
    return "";
  }

  const subjectFromSettings = subjects.find((entry) => subjectToLessonFileToken(entry.name) === token);
  if (subjectFromSettings) {
    return subjectFromSettings.name;
  }

  return token.replace(/-/g, " ");
}
