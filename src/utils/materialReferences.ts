/**
 * Helpers for recognising material references in lesson and mindmap JSON.
 *
 * Material links store paths relative to the `Materials` root. Renaming or
 * moving one material changes that filesystem path, so references that equal
 * the old path (or live below it when a folder is renamed) become stale.
 */

function normalizeRelativePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/\/+$/, "");
}

/**
 * True when a stored material reference would be broken by renaming or moving
 * `oldRelativePath`. Matching is segment-aware so a same-named sibling or a
 * path with only a shared prefix is left untouched.
 */
export function materialReferenceMatchesRename(
  referencePath: string,
  oldRelativePath: string,
): boolean {
  const reference = normalizeRelativePath(referencePath);
  const oldPath = normalizeRelativePath(oldRelativePath);
  if (!reference || !oldPath) {
    return false;
  }
  return reference === oldPath || reference.startsWith(`${oldPath}/`);
}

function walkTipTapMaterialReferences(value: unknown, refs: string[]): void {
  if (Array.isArray(value)) {
    for (const child of value) {
      walkTipTapMaterialReferences(child, refs);
    }
    return;
  }
  if (!value || typeof value !== "object") {
    return;
  }

  const record = value as Record<string, unknown>;
  if (record.type === "materialLink" && record.attrs && typeof record.attrs === "object") {
    const attrs = record.attrs as Record<string, unknown>;
    const filePath =
      typeof attrs.filePath === "string"
        ? attrs.filePath
        : typeof attrs.fileName === "string"
          ? attrs.fileName
          : "";
    if (filePath) {
      refs.push(filePath);
    }
  }

  for (const child of Object.values(record)) {
    walkTipTapMaterialReferences(child, refs);
  }
}

/** Collect all material-link node paths from a lesson document JSON value. */
export function collectLessonMaterialReferences(data: unknown): string[] {
  const refs: string[] = [];
  walkTipTapMaterialReferences(data, refs);
  return refs;
}

function walkMindmapMaterialReferences(value: unknown, refs: string[]): void {
  if (Array.isArray(value)) {
    for (const child of value) {
      walkMindmapMaterialReferences(child, refs);
    }
    return;
  }
  if (!value || typeof value !== "object") {
    return;
  }

  const record = value as Record<string, unknown>;
  const nodeData = record.data;
  if (nodeData && typeof nodeData === "object") {
    const materialPath = (nodeData as Record<string, unknown>).materialPath;
    if (typeof materialPath === "string" && materialPath) {
      refs.push(materialPath);
    }
  }

  for (const child of Object.values(record)) {
    walkMindmapMaterialReferences(child, refs);
  }
}

/** Collect all material node paths from a mindmap document JSON value. */
export function collectMindmapMaterialReferences(data: unknown): string[] {
  const refs: string[] = [];
  walkMindmapMaterialReferences(data, refs);
  return refs;
}
