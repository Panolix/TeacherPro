import type { LessonData } from "../store";

/** A filename can change; a document's identity must not. */
export function ensureLessonIdentity(lesson: LessonData): LessonData {
  return {
    ...lesson,
    id: typeof lesson.id === "string" && lesson.id.trim()
      ? lesson.id
      : crypto.randomUUID(),
  };
}

export function duplicateLessonData(lesson: LessonData): LessonData {
  const baseTopic = (lesson.metadata.topic || "").replace(/\s*\(Copy\)$/i, "").trim();
  const topic = baseTopic ? `${baseTopic} (Copy)` : baseTopic;
  return {
    ...lesson,
    id: crypto.randomUUID(),
    metadata: { ...lesson.metadata, topic, createdAt: new Date().toISOString() },
  };
}

export function lessonDocumentKey(vaultPath: string | null, lesson: LessonData | null, filePath: string | null): string {
  return `${vaultPath ?? ""}:lesson:${lesson?.id ?? filePath ?? ""}`;
}

/** Legacy files need a session identity without writing to disk just to open them. */
export class LessonIdentityRegistry {
  private ids = new Map<string, string>();
  private renamedTargets = new Map<string, string>();

  private static normalize(filePath: string): string {
    return filePath.replace(/\\/g, "/").replace(/\/+$/, "");
  }

  identify(filePath: string, lesson: LessonData): LessonData {
    const path = LessonIdentityRegistry.normalize(filePath);
    const identified = ensureLessonIdentity({ ...lesson, id: lesson.id || this.ids.get(path) });
    this.ids.set(path, identified.id!);
    return identified;
  }

  rebind(source: string, target: string | null): void {
    const from = LessonIdentityRegistry.normalize(source);
    const to = target ? LessonIdentityRegistry.normalize(target) : null;
    for (const [path, id] of Array.from(this.ids)) {
      if (path === from || path.startsWith(`${from}/`)) {
        this.ids.delete(path);
        if (to) this.ids.set(to + path.slice(from.length), id);
      }
    }
    if (to) {
      this.renamedTargets.set(to, from);
    }
  }

  /** True only when `oldPath -> newPath` was a recorded rename/rebind (not a
   * distinct file that merely shares the same lesson id). */
  wasRenamed(oldPath: string, newPath: string): boolean {
    if (!oldPath || !newPath) return false;
    return (
      this.renamedTargets.get(LessonIdentityRegistry.normalize(newPath)) ===
      LessonIdentityRegistry.normalize(oldPath)
    );
  }
}
