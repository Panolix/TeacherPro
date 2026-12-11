import { ask } from "@tauri-apps/plugin-dialog";
import {
  readDir,
  writeTextFile,
  readTextFile,
  rename,
  mkdir,
  exists,
  copyFile,
  remove,
} from "@tauri-apps/plugin-fs";
import { join } from "@tauri-apps/api/path";
import { invoke } from "@tauri-apps/api/core";
import { load } from "@tauri-apps/plugin-store";
import { t } from "../i18n/translations";
import {
  addTrashManifestEntry,
  parseTrashManifest,
  TRASH_SECTIONS,
  type TrashManifest,
  type TrashSection,
} from "../utils/trash";
import { flushOpenDocuments } from "../utils/closeFlush";
import { duplicateLessonData, LessonIdentityRegistry } from "../utils/lessonIdentity";
import {
  AI_CONTEXT_SIZES,
  type AppState,
  type LessonData,
  type LessonMetadata,
  type MaterialEntry,
  type RecentItem,
  type SidebarOrderMap,
  type SidebarSectionKey,
  type SubjectConfig,
  type UISettings,
} from "./types";

export const STORE_KEY = "teacherpro-settings.json";
export const SETTINGS_BACKUP_DIR = ".teacherpro";
export const SETTINGS_BACKUP_FILE = "ui-settings.backup.json";
export const TRASH_MANIFEST_FILE = "trash.json";
export const SIDEBAR_ORDER_FILE = "sidebar-order.json";
export const lessonIdentityRegistry = new LessonIdentityRegistry();

let getLanguageFn: () => "en" | "de" = () => "de";
let getIsInitializedFn: () => boolean = () => false;

/**
 * Bind store getters from `src/store.ts` after store creation so helpers avoid
 * a circular module import on `src/store.ts`.
 */
export function bindStoreAccessors(accessors: {
  getLanguage: () => "en" | "de";
  getIsInitialized: () => boolean;
}): void {
  getLanguageFn = accessors.getLanguage;
  getIsInitializedFn = accessors.getIsInitialized;
}

export function parseSidebarOrder(raw: string | null): SidebarOrderMap {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as { folders?: unknown };
    const folders = parsed?.folders;
    if (!folders || typeof folders !== "object" || Array.isArray(folders)) {
      return {};
    }

    const result: SidebarOrderMap = {};
    for (const [folderPath, value] of Object.entries(
      folders as Record<string, unknown>,
    )) {
      if (!Array.isArray(value)) continue;
      result[folderPath] = value.filter(
        (item): item is string => typeof item === "string",
      );
    }
    return result;
  } catch (error) {
    console.warn("Could not parse sidebar order", error);
    return {};
  }
}

export async function readSidebarOrder(vaultPath: string): Promise<SidebarOrderMap> {
  try {
    const orderPath = await join(
      vaultPath,
      SETTINGS_BACKUP_DIR,
      SIDEBAR_ORDER_FILE,
    );
    if (!(await exists(orderPath))) return {};
    return parseSidebarOrder(await readTextFile(orderPath));
  } catch (error) {
    console.warn("Could not read sidebar order", error);
    return {};
  }
}

let sidebarOrderWriteChain: Promise<void> = Promise.resolve();

export function writeSidebarOrder(
  vaultPath: string,
  order: SidebarOrderMap,
): Promise<void> {
  const run = sidebarOrderWriteChain.then(async () => {
    const settingsDir = await join(vaultPath, SETTINGS_BACKUP_DIR);
    await mkdir(settingsDir, { recursive: true });
    await writeTextFileAtomic(
      await join(settingsDir, SIDEBAR_ORDER_FILE),
      JSON.stringify({ version: 1, folders: order }, null, 2),
    );
  });
  sidebarOrderWriteChain = run.catch((error) => {
    console.warn("Could not write sidebar order", error);
  });
  return run;
}

let trashManifestWriteChain: Promise<void> = Promise.resolve();

export async function readTrashManifest(vaultPath: string): Promise<TrashManifest> {
  try {
    const manifestPath = await join(
      vaultPath,
      SETTINGS_BACKUP_DIR,
      TRASH_MANIFEST_FILE,
    );
    if (!(await exists(manifestPath))) {
      return parseTrashManifest(null);
    }
    return parseTrashManifest(await readTextFile(manifestPath));
  } catch (error) {
    console.warn("Could not read trash manifest", error);
    return parseTrashManifest(null);
  }
}

export function updateTrashManifest(
  vaultPath: string,
  update: (manifest: TrashManifest) => TrashManifest,
): Promise<void> {
  const run = trashManifestWriteChain.then(async () => {
    const manifest = await readTrashManifest(vaultPath);
    const next = update(manifest);
    const dir = await join(vaultPath, SETTINGS_BACKUP_DIR);
    await mkdir(dir, { recursive: true });
    await writeTextFileAtomic(
      await join(dir, TRASH_MANIFEST_FILE),
      JSON.stringify(next, null, 2),
    );
  });
  trashManifestWriteChain = run.catch((error) => {
    console.warn("Could not update trash manifest", error);
  });
  return run;
}

/**
 * Register paths in the Tauri fs scope at runtime (canonicalized on the Rust
 * side). The static scope is intentionally narrow, so every path the frontend
 * wants to read or write must be granted here or by a dialog selection.
 */
export async function registerFsPaths(paths: Array<string | null | undefined>): Promise<void> {
  const cleaned = paths.filter(
    (path): path is string => typeof path === "string" && path.trim().length > 0,
  );

  try {
    await invoke("allow_fs_scopes", { paths: cleaned });
  } catch (error) {
    console.warn("Could not register fs scope", error);
  }
}

export async function grantVaultScope(path: string | null): Promise<void> {
  if (path) await invoke("allow_fs_scopes", { paths: [path] });
}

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

export function persistRecents(recents: RecentItem[]): void {
  try {
    localStorage.setItem("tp-recents", JSON.stringify(recents));
  } catch {
    // Recent entries are a convenience; storage failures are non-fatal.
  }
}

/**
 * Write a file atomically: content goes to a temp file in the same directory
 * (so the rename stays on one volume), then the temp file replaces the target.
 * A crash mid-write can then only lose the temp file, never truncate the
 * document. std::fs::rename (backing the Tauri fs plugin) replaces existing
 * files on Windows, macOS and Linux. If the replace fails because the target
 * is briefly locked, keep the complete temp file as a recovery copy and fail
 * the save rather than truncating the user's only document.
 */
export async function writeTextFileAtomic(path: string, contents: string): Promise<void> {
  const tmpPath = `${path}.${Date.now()}-${Math.random().toString(36).slice(2, 8)}.tmp`;
  await writeTextFile(tmpPath, contents);
  try {
    await rename(tmpPath, path);
  } catch (error) {
    throw new Error(`Atomic replace failed; recovery copy retained at ${tmpPath}: ${String(error)}`);
  }
}

/**
 * Keep two rolling backups of a document before an in-place write replaces
 * it. Without this, autosave overwrites the only copy — a stray select-all +
 * delete + autosave would destroy content with no recovery point (the trash
 * only helps when files are deleted, not when they are overwritten).
 * Backups live in `<vault>/.teacherpro/document-backups/` keyed by the
 * vault-relative path (separators flattened). Best-effort: a backup failure
 * must never block the actual save.
 */
export async function backupDocumentBeforeWrite(vaultPath: string, filePath: string): Promise<void> {
  try {
    if (!(await exists(filePath))) {
      return;
    }
    const previousContent = await readTextFile(filePath);

    const vaultNorm = vaultPath.replace(/\\/g, "/").replace(/\/+$/, "") + "/";
    const fileNorm = filePath.replace(/\\/g, "/");
    const relativePath = fileNorm.startsWith(vaultNorm)
      ? fileNorm.slice(vaultNorm.length)
      : fileNorm;
    // The readable key flattens separators, but flattening alone can collide
    // (e.g. "A B.json" vs "A_B.json") — append a short hash of the exact
    // relative path so every document gets its own backup slots.
    let hash = 5381;
    for (let i = 0; i < relativePath.length; i++) {
      hash = ((hash * 33) ^ relativePath.charCodeAt(i)) >>> 0;
    }
    const hashHex = hash.toString(16).padStart(8, "0");
    const readableKey = relativePath
      .replace(/[\/\\]/g, "__")
      .replace(/[^a-zA-Z0-9._-]/g, "_")
      .slice(0, 140);

    const backupsDir = await join(vaultPath, SETTINGS_BACKUP_DIR, "document-backups");
    await mkdir(backupsDir, { recursive: true });
    const bak1 = await join(backupsDir, `${readableKey}-${hashHex}.bak-1`);
    const bak2 = await join(backupsDir, `${readableKey}-${hashHex}.bak-2`);

    if (await exists(bak2)) {
      await remove(bak2);
    }
    if (await exists(bak1)) {
      await rename(bak1, bak2);
    }
    await writeTextFile(bak1, previousContent);
  } catch (error) {
    console.warn("Could not create document backup", error);
  }
}

/**
 * Compare two vault paths regardless of the platform separator (Windows uses
 * backslashes, macOS/Linux forward slashes; Tauri's join() returns native
 * separators on each).
 */
export const sameVaultPath = (a: string, b: string) =>
  a.replace(/\\/g, "/") === b.replace(/\\/g, "/");

export const normalizeVaultPath = (path: string) =>
  path.replace(/\\/g, "/").replace(/\/+$/, "");

/**
 * Returns the child-relative suffix when `candidate` is `parent` itself or
 * lives below it, otherwise null. Used to keep the active document bound to a
 * file when its parent folder is renamed, moved or deleted.
 */
export function relativePathWithin(candidate: string, parent: string): string | null {
  const normalizedCandidate = normalizeVaultPath(candidate);
  const normalizedParent = normalizeVaultPath(parent);
  if (normalizedCandidate === normalizedParent) {
    return "";
  }
  if (normalizedCandidate.startsWith(`${normalizedParent}/`)) {
    return normalizedCandidate.slice(normalizedParent.length + 1);
  }
  return null;
}

export function appendRelativePath(base: string, relative: string): string {
  if (!relative) {
    return base;
  }
  const separator = base.includes("\\") ? "\\" : "/";
  return `${base.replace(/[\\/]+$/, "")}${separator}${relative.replace(/\//g, separator)}`;
}

const MIN_DEFAULT_LESSON_TABLE_BODY_ROWS = 1;
const MAX_DEFAULT_LESSON_TABLE_BODY_ROWS = 12;

export function clampDefaultLessonTableBodyRows(value: unknown): number {
  const numericValue =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number(value)
        : Number.NaN;

  if (!Number.isFinite(numericValue)) {
    return 4;
  }

  return Math.max(
    MIN_DEFAULT_LESSON_TABLE_BODY_ROWS,
    Math.min(MAX_DEFAULT_LESSON_TABLE_BODY_ROWS, Math.round(numericValue)),
  );
}

export function normalizeBooleanRecord(value: unknown): Record<string, boolean> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }

  const normalized: Record<string, boolean> = {};
  for (const [key, entryValue] of Object.entries(value as Record<string, unknown>)) {
    if (key.trim().length === 0 || typeof entryValue !== "boolean") {
      continue;
    }
    normalized[key] = entryValue;
  }

  return normalized;
}

export const DEFAULT_UI_SETTINGS: UISettings = {
  themeMode: "dark",
  accentColor: "blue",
  lessonPaperTone: "light",
  mindmapPaperTone: "dark",
  defaultLessonTableBodyRows: 4,
  sidebarOpen: true,
  lessonZoomMode: "fit",
  lessonZoomFixed: 1.0,
  sidebarSearchCollapsed: false,
  expandedMaterialFolders: {},
  expandedTrashFolders: {},
  calendarCollapsed: false,
  sectionCollapsed: {
    lessonPlans: false,
    mindmaps: false,
    materials: false,
    trash: false,
  },
  debugMode: false,
  showActionButtonLabels: false,
  subjects: [],
  aiEnabled: false,
  aiV3ChatModelId: null,
  aiV3RewriteModelId: null,
  aiV3ContextSize: null,
  aiPersistChats: true,
  aiChatHistoryLimit: 20,
  aiTemperature: 0.7,
  aiSystemPrompt: "",
  aiThinkingEnabled: true,
  aiTranslateTargetLanguage: "English",
  trashAutoClearDays: 30,
  language: "de",
};

export function normalizeUiSettings(raw: Partial<UISettings> | null | undefined): UISettings {
  const source = raw || {};
  const sectionSource: Partial<Record<SidebarSectionKey, boolean>> = source.sectionCollapsed || {};

  return {
    ...DEFAULT_UI_SETTINGS,
    ...source,
    themeMode:
      source.themeMode === "light" || source.themeMode === "dark"
        ? source.themeMode
        : DEFAULT_UI_SETTINGS.themeMode,
    // Lesson paper is fixed to light and mindmap paper is fixed to dark.
    lessonPaperTone: "light",
    mindmapPaperTone: "dark",
    defaultLessonTableBodyRows: clampDefaultLessonTableBodyRows(source.defaultLessonTableBodyRows),
    sidebarOpen:
      typeof source.sidebarOpen === "boolean"
        ? source.sidebarOpen
        : DEFAULT_UI_SETTINGS.sidebarOpen,
    lessonZoomMode:
      source.lessonZoomMode === "fixed" || source.lessonZoomMode === "fit"
        ? source.lessonZoomMode
        : DEFAULT_UI_SETTINGS.lessonZoomMode,
    lessonZoomFixed:
      typeof source.lessonZoomFixed === "number" && Number.isFinite(source.lessonZoomFixed)
        ? Math.max(0.5, Math.min(2.0, source.lessonZoomFixed))
        : DEFAULT_UI_SETTINGS.lessonZoomFixed,
    sidebarSearchCollapsed:
      typeof source.sidebarSearchCollapsed === "boolean"
        ? source.sidebarSearchCollapsed
        : DEFAULT_UI_SETTINGS.sidebarSearchCollapsed,
    expandedMaterialFolders: normalizeBooleanRecord(source.expandedMaterialFolders),
    expandedTrashFolders: normalizeBooleanRecord(source.expandedTrashFolders),
    sectionCollapsed: {
      lessonPlans: sectionSource.lessonPlans ?? DEFAULT_UI_SETTINGS.sectionCollapsed.lessonPlans,
      mindmaps: sectionSource.mindmaps ?? DEFAULT_UI_SETTINGS.sectionCollapsed.mindmaps,
      materials: sectionSource.materials ?? DEFAULT_UI_SETTINGS.sectionCollapsed.materials,
      trash: sectionSource.trash ?? DEFAULT_UI_SETTINGS.sectionCollapsed.trash,
    },
    subjects: Array.isArray(source.subjects) ? source.subjects : DEFAULT_UI_SETTINGS.subjects,
    aiV3ChatModelId:
      typeof source.aiV3ChatModelId === "string" && source.aiV3ChatModelId.trim()
        ? source.aiV3ChatModelId
        : null,
    aiV3RewriteModelId:
      typeof source.aiV3RewriteModelId === "string" && source.aiV3RewriteModelId.trim()
        ? source.aiV3RewriteModelId
        : null,
    aiV3ContextSize:
      typeof source.aiV3ContextSize === "number" &&
      AI_CONTEXT_SIZES.includes(source.aiV3ContextSize)
        ? source.aiV3ContextSize
        : null,
    aiTranslateTargetLanguage:
      typeof source.aiTranslateTargetLanguage === "string" && source.aiTranslateTargetLanguage.trim()
        ? source.aiTranslateTargetLanguage
        : DEFAULT_UI_SETTINGS.aiTranslateTargetLanguage,
    trashAutoClearDays:
      source.trashAutoClearDays === null
        ? null
        : typeof source.trashAutoClearDays === "number" && source.trashAutoClearDays >= 1
          ? Math.floor(source.trashAutoClearDays)
          : DEFAULT_UI_SETTINGS.trashAutoClearDays,
    language:
      source.language === "en" || source.language === "de"
        ? source.language
        : DEFAULT_UI_SETTINGS.language,
  };
}

export function applyUiSettingsToState(settings: UISettings): Partial<AppState> {
  return {
    themeMode: settings.themeMode,
    accentColor: settings.accentColor,
    lessonPaperTone: settings.lessonPaperTone,
    mindmapPaperTone: settings.mindmapPaperTone,
    defaultLessonTableBodyRows: settings.defaultLessonTableBodyRows,
    sidebarOpen: settings.sidebarOpen,
    lessonZoomMode: settings.lessonZoomMode,
    lessonZoomFixed: settings.lessonZoomFixed,
    sidebarSearchCollapsed: settings.sidebarSearchCollapsed,
    expandedMaterialFolders: settings.expandedMaterialFolders,
    expandedTrashFolders: settings.expandedTrashFolders,
    calendarCollapsed: settings.calendarCollapsed,
    sectionCollapsed: settings.sectionCollapsed,
    debugMode: settings.debugMode,
    showActionButtonLabels: settings.showActionButtonLabels,
    subjects: settings.subjects,
    aiEnabled: settings.aiEnabled,
    aiV3ChatModelId: settings.aiV3ChatModelId,
    aiV3RewriteModelId: settings.aiV3RewriteModelId,
    aiV3ContextSize: settings.aiV3ContextSize,
    aiPersistChats: settings.aiPersistChats,
    aiChatHistoryLimit: settings.aiChatHistoryLimit,
    aiTemperature: settings.aiTemperature,
    aiSystemPrompt: settings.aiSystemPrompt,
    aiThinkingEnabled: settings.aiThinkingEnabled,
    aiTranslateTargetLanguage: settings.aiTranslateTargetLanguage,
    trashAutoClearDays: settings.trashAutoClearDays,
    language: settings.language,
  };
}

export async function writeUiSettingsBackup(vaultPath: string, uiSettings: UISettings): Promise<void> {
  const backupDirPath = await join(vaultPath, SETTINGS_BACKUP_DIR);
  await mkdir(backupDirPath, { recursive: true });

  const backupFilePath = await join(backupDirPath, SETTINGS_BACKUP_FILE);
  const payload = {
    version: 1,
    updatedAt: new Date().toISOString(),
    uiSettings,
  };

  await writeTextFileAtomic(backupFilePath, JSON.stringify(payload, null, 2));
}

export async function readUiSettingsBackup(vaultPath: string): Promise<Partial<UISettings> | null> {
  try {
    const backupDirPath = await join(vaultPath, SETTINGS_BACKUP_DIR);
    const backupFilePath = await join(backupDirPath, SETTINGS_BACKUP_FILE);
    if (!(await exists(backupFilePath))) {
      return null;
    }

    const raw = await readTextFile(backupFilePath);
    const parsed = JSON.parse(raw) as { uiSettings?: Partial<UISettings> };
    if (!parsed || typeof parsed !== "object" || !parsed.uiSettings) {
      return null;
    }

    return parsed.uiSettings;
  } catch (error) {
    console.warn("Could not read settings backup", error);
    return null;
  }
}

export function createTrashName(originalName: string): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return `${stamp}-${originalName}`;
}

export function pruneEmptyTrashSections(entries: MaterialEntry[]): MaterialEntry[] {
  const sectionNames = new Set<string>(TRASH_SECTIONS);
  return entries.filter((entry) => !sectionNames.has(entry.name) || entry.children.length > 0);
}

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

export async function buildLessonSearchIndex(
  vaultPath: string,
  lessonTree: MaterialEntry[],
): Promise<Record<string, string>> {
  const lessonPlansFolder = await join(vaultPath, "Lesson Plans");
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
          lessonPlansFolder,
          ...entry.relativePath.split("/").filter(Boolean),
        );
        try {
          const text = await readTextFile(filePath);
          result[entry.relativePath] = buildLessonSearchText(JSON.parse(text));
        } catch {
          result[entry.relativePath] = "";
        }
      }),
    );
  };

  await walk(lessonTree);
  return result;
}

export async function buildMindmapSearchIndex(
  vaultPath: string,
  mindmapTree: MaterialEntry[],
): Promise<Record<string, string>> {
  const mindmapsFolder = await join(vaultPath, "Mindmaps");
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
          mindmapsFolder,
          ...entry.relativePath.split("/").filter(Boolean),
        );
        try {
          const text = await readTextFile(filePath);
          result[entry.relativePath] = buildMindmapSearchText(JSON.parse(text));
        } catch {
          result[entry.relativePath] = "";
        }
      }),
    );
  };

  await walk(mindmapTree);
  return result;
}

export async function relativePathForRoot(
  vaultPath: string,
  root: "Lesson Plans" | "Mindmaps" | "Materials",
  filePath: string,
): Promise<string | null> {
  const rootFolder = await join(vaultPath, root);
  const prefix = rootFolder.replace(/\\/g, "/").replace(/\/+$/, "") + "/";
  const normalized = filePath.replace(/\\/g, "/");
  return normalized.startsWith(prefix) ? normalized.slice(prefix.length) : null;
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

  // Walk the full tree recursively so nested lessons (e.g. "History/Lesson.json")
  // are indexed by their full relativePath — the same key CalendarView uses.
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

// Serialize settings writes: each persist does a load-modify-save cycle, so
// concurrent calls (rapid slider drags, quick folder toggles) must not
// interleave, or a merged patch can be overwritten by a stale snapshot.
let uiSettingsPersistChain: Promise<void> = Promise.resolve();

export function awaitUiSettingsPersistChain(): Promise<void> {
  return uiSettingsPersistChain;
}

export function persistUiSettings(patch: Partial<UISettings>): Promise<void> {
  // Nothing may write settings before initVault has loaded the saved store
  // and the vault settings backup. Otherwise a startup setter can replace a
  // portable settings backup with defaults.
  if (!getIsInitializedFn()) {
    return Promise.resolve();
  }

  const run = uiSettingsPersistChain.then(() => writeUiSettings(patch));
  uiSettingsPersistChain = run.catch((error) => {
    console.warn("Could not persist UI settings", error);
  });
  return run;
}

export async function writeUiSettings(patch: Partial<UISettings>): Promise<void> {
  const store = await load(STORE_KEY, { autoSave: true, defaults: {} });
  const current = (await store.get<Partial<UISettings>>("uiSettings")) || {};
  const mergedSectionCollapsed: Record<SidebarSectionKey, boolean> = {
    lessonPlans:
      patch.sectionCollapsed?.lessonPlans ??
      current.sectionCollapsed?.lessonPlans ??
      DEFAULT_UI_SETTINGS.sectionCollapsed.lessonPlans,
    mindmaps:
      patch.sectionCollapsed?.mindmaps ??
      current.sectionCollapsed?.mindmaps ??
      DEFAULT_UI_SETTINGS.sectionCollapsed.mindmaps,
    materials:
      patch.sectionCollapsed?.materials ??
      current.sectionCollapsed?.materials ??
      DEFAULT_UI_SETTINGS.sectionCollapsed.materials,
    trash:
      patch.sectionCollapsed?.trash ??
      current.sectionCollapsed?.trash ??
      DEFAULT_UI_SETTINGS.sectionCollapsed.trash,
  };

  const next = normalizeUiSettings({
    ...current,
    ...patch,
    sectionCollapsed: mergedSectionCollapsed,
  });

  await store.set("uiSettings", next);
  await store.save();

  const savedVault = await store.get<{ path: string }>("vault");
  if (savedVault?.path) {
    try {
      await writeUiSettingsBackup(savedVault.path, next);
    } catch (error) {
      console.warn("Could not update settings backup", error);
    }
  }
}

export const byName = (a: { name?: string }, b: { name?: string }) =>
  (a.name || "").localeCompare(b.name || "");

export async function readMaterialTree(
  absolutePath: string,
  relativePrefix = "",
): Promise<MaterialEntry[]> {
  const entries = (await readDir(absolutePath))
    .filter((entry) => entry.name && !entry.name.startsWith("."))
    .sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) {
        return a.isDirectory ? -1 : 1;
      }
      return byName(a, b);
    });

  const tree: MaterialEntry[] = [];

  for (const entry of entries) {
    const relativePath = relativePrefix ? `${relativePrefix}/${entry.name}` : entry.name;

    if (entry.isDirectory) {
      const childPath = await join(absolutePath, entry.name);
      const children = await readMaterialTree(childPath, relativePath);
      tree.push({
        name: entry.name,
        relativePath,
        isDirectory: true,
        children,
      });
    } else {
      tree.push({
        name: entry.name,
        relativePath,
        isDirectory: false,
        children: [],
      });
    }
  }

  return tree;
}

export const extractBaseName = (path: string) => path.split(/[\/\\]/).pop() || path;

export async function ensureUniqueTargetPath(targetDirectory: string, fileName: string): Promise<string> {
  let candidate = await join(targetDirectory, fileName);
  let suffix = 1;

  while (await exists(candidate)) {
    const dotIndex = fileName.lastIndexOf(".");
    const hasExtension = dotIndex > 0;
    const stem = hasExtension ? fileName.slice(0, dotIndex) : fileName;
    const extension = hasExtension ? fileName.slice(dotIndex) : "";
    const nextName = `${stem}-${suffix}${extension}`;
    candidate = await join(targetDirectory, nextName);
    suffix += 1;
  }

  return candidate;
}

export async function copyDirectoryRecursive(sourceDir: string, destinationDir: string): Promise<void> {
  await mkdir(destinationDir, { recursive: true });
  const entries = await readDir(sourceDir);

  for (const entry of entries) {
    if (!entry.name || entry.name.startsWith(".")) {
      continue;
    }

    const sourcePath = await join(sourceDir, entry.name);
    const destinationPath = await join(destinationDir, entry.name);

    if (entry.isDirectory) {
      await copyDirectoryRecursive(sourcePath, destinationPath);
    } else {
      await copyFile(sourcePath, destinationPath);
    }
  }
}

export async function movePathToTrash(
  vaultPath: string,
  sourcePath: string,
  trashSection: TrashSection,
  originalName: string,
  isDirectory = false,
): Promise<boolean> {
  if (!(await exists(sourcePath))) {
    return false;
  }

  const trashRoot = await join(vaultPath, "Trash", trashSection);
  await mkdir(trashRoot, { recursive: true });

  const trashName = createTrashName(originalName);
  const trashTargetPath = await ensureUniqueTargetPath(trashRoot, trashName);

  try {
    await rename(sourcePath, trashTargetPath);

    const sectionRoot = await join(vaultPath, trashSection);
    const originalRelativePath =
      relativePathWithin(sourcePath, sectionRoot) ?? originalName;
    const recordedTrashName = extractBaseName(trashTargetPath);

    try {
      await updateTrashManifest(vaultPath, (manifest) =>
        addTrashManifestEntry(manifest, {
          trashName: recordedTrashName,
          section: trashSection,
          originalRelativePath,
          deletedAt: new Date().toISOString(),
          isDirectory,
        }),
      );
    } catch (manifestError) {
      console.warn("Could not record trash manifest entry", manifestError);
    }

    return true;
  } catch (error) {
    // During rapid bulk actions the file may already have been moved by a prior pass.
    if (!(await exists(sourcePath))) {
      return false;
    }
    throw error;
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
 * Older lessons were created with a static "Neue Stunde" / "New Lesson Plan"
 * heading. That heading is now replaced by the editable topic field, so drop
 * it when it is the first non-empty block of the document. Leading empty
 * paragraphs are skipped because pressing Enter at the start of the old
 * heading left them above it. Only the exact default text is removed;
 * user-written headings are left untouched.
 */
export function stripLegacyLessonHeading(content: unknown): unknown {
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
  };
}

export function subjectToLessonFileToken(subject: string): string {
  return subject.trim().replace(/[^a-zA-Z0-9\-_ ]/g, "").replace(/\s+/g, "-");
}

export function fallbackSubjectFromLessonFileName(fileName: string, subjects: SubjectConfig[]): string {
  // Strip folder prefix before pattern matching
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

export function tr(key: string, params?: Record<string, string | number>): string {
  return t(getLanguageFn(), key, params);
}

export function alertT(key: string, params?: Record<string, string | number>): void {
  alert(tr(key, params));
}

/**
 * Flush the currently open document before switching, renaming or deleting
 * the file it lives in. If the write fails, let the user decide whether to
 * continue (and explicitly discard the pending changes) or stay put.
 */
export async function flushBeforeDocumentChange(): Promise<boolean> {
  const result = await flushOpenDocuments();
  if (result.ok) {
    return true;
  }
  return ask(tr("alerts.saveBeforeSwitch"), {
    title: tr("statusBar.saveFailed"),
    kind: "warning",
    okLabel: tr("common.yes"),
    cancelLabel: tr("common.no"),
  });
}
