import { create } from "zustand";
import { ask, open } from "@tauri-apps/plugin-dialog";
import {
  readDir,
  DirEntry,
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
import { load } from '@tauri-apps/plugin-store';
import { t } from "./i18n/translations";
import {
  addTrashManifestEntry,
  findTrashManifestEntry,
  isTrashEntryExpired,
  parseTrashManifest,
  removeTrashManifestEntry,
  stripTrashEntryName,
  TRASH_SECTIONS,
  type TrashManifest,
  type TrashSection,
} from "./utils/trash";
import { enqueueDocumentWrite } from "./utils/documentWriteQueue";
import { flushOpenDocuments } from "./utils/closeFlush";
import { duplicateLessonData, LessonIdentityRegistry } from "./utils/lessonIdentity";
import {
  isPlaceholderLessonFileName,
  isValidVaultEntryName,
  sanitizeLessonFileStem,
} from "./utils/lessonFileName";

export interface LessonMetadata {
  /**
   * Deprecated. Kept optional so older lesson files still parse; the field is
   * no longer shown or edited and is not carried into normalized metadata.
   */
  teacher?: string;
  createdAt: string;
  plannedFor: string | null;
  subject: string;
  className?: string;
  period?: string;
  room?: string;
  topic?: string;
  calendarOrder?: number;
}

export interface LessonData {
  version: 1;
  id?: string;
  metadata: LessonMetadata;
  notes?: string;
  content: any; // TipTap JSON
}

export interface MindmapData {
  version: 1;
  nodes: any[];
  edges: any[];
}

export interface MaterialEntry {
  name: string;
  relativePath: string;
  isDirectory: boolean;
  children: MaterialEntry[];
}

export type VaultRoot = "Lesson Plans" | "Mindmaps" | "Materials";

export interface RecentItem {
  type: "lesson" | "mindmap";
  relativePath: string; // relative to root folder
  openedAt: number;
}

export interface DraggedMaterialRef {
  relativePath: string;
  isDirectory: boolean;
}

export interface PendingMaterialDropRef {
  relativePath: string;
  isDirectory: boolean;
  clientX: number;
  clientY: number;
}

export interface DebugEventEntry {
  id: number;
  timestamp: string;
  source: string;
  action: string;
  detail?: string;
}

export type ThemeMode = "dark" | "light";
export type AccentColor = string;
export type PaperTone = "light" | "dark";
export type SidebarSectionKey = "lessonPlans" | "mindmaps" | "materials" | "trash";

export interface SubjectConfig {
  name: string;
  color: string;
}

export interface SubjectDbFile {
  name: string;
  is_embedded: boolean;
  chunk_count: number;
}

export interface SubjectDbTopic {
  name: string;
  chunk_count: number;
  pending_pdfs: number;
  files: SubjectDbFile[];
}

export interface SubjectDbGrade {
  name: string;
  topics: SubjectDbTopic[];
  files: SubjectDbFile[];
}

export interface SubjectDbInfo {
  subject: string;
  grades: SubjectDbGrade[];
  files: SubjectDbFile[];
}

export interface ScoredChunk {
  id: string;
  text: string;
  source: string;
  page: number;
  subject: string;
  grade: string;
  topic: string;
  score: number;
}

export interface ChatContextBudget {
  totalTokens: number;
  usedByLesson: number;
  usedByHistory: number;
  usedByRag: number;
  usedBySystem: number;
  usedByUser: number;
  freeTokens: number;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "developer";
  content: string;
}

interface SaveLessonOptions {
  allowRename?: boolean;
}

export const AI_CONTEXT_SIZES: number[] = [4096, 8192, 16384, 32768, 65536, 131072];

interface UISettings {
  themeMode: ThemeMode;
  accentColor: AccentColor;
  lessonPaperTone: PaperTone;
  mindmapPaperTone: PaperTone;
  defaultLessonTableBodyRows: number;
  sidebarOpen: boolean;
  lessonZoomMode: "fit" | "fixed";
  lessonZoomFixed: number;
  sidebarSearchCollapsed: boolean;
  expandedMaterialFolders: Record<string, boolean>;
  expandedTrashFolders: Record<string, boolean>;
  calendarCollapsed: boolean;
  sectionCollapsed: Record<SidebarSectionKey, boolean>;
  debugMode: boolean;
  showActionButtonLabels: boolean;
  subjects: SubjectConfig[];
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
  trashAutoClearDays: number | null;
  language: "en" | "de";
}

interface AppState {
  isInitialized: boolean;
  vaultPath: string | null;
  lessonPlans: DirEntry[];
  mindmaps: DirEntry[];
  lessonTree: MaterialEntry[];
  mindmapTree: MaterialEntry[];
  materials: MaterialEntry[];
  trashEntries: MaterialEntry[];
  recents: RecentItem[];
  lessonSearchIndex: Record<string, string>;
  mindmapSearchIndex: Record<string, string>;
  isSearchIndexing: boolean;
  themeMode: ThemeMode;
  accentColor: AccentColor;
  lessonPaperTone: PaperTone;
  mindmapPaperTone: PaperTone;
  defaultLessonTableBodyRows: number;
  sidebarSearchCollapsed: boolean;
  lessonZoomMode: "fit" | "fixed";
  lessonZoomFixed: number;
  lessonFitZoom: number;
  expandedMaterialFolders: Record<string, boolean>;
  expandedTrashFolders: Record<string, boolean>;
  calendarCollapsed: boolean;
  sectionCollapsed: Record<SidebarSectionKey, boolean>;
  debugMode: boolean;
  showActionButtonLabels: boolean;
  subjects: SubjectConfig[];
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
  trashAutoClearDays: number | null;
  language: "en" | "de";
  lessonSubjectIndex: Record<string, string>;
  lessonClassIndex: Record<string, string>;
  lessonPeriodIndex: Record<string, string>;
  lessonRoomIndex: Record<string, string>;
  lessonTopicIndex: Record<string, string>;
  lessonPlannedDateIndex: Record<string, string | null>;
  lessonCalendarOrderIndex: Record<string, number>;
  vaultItemOrder: Record<string, string[]>;
  debugEvents: DebugEventEntry[];
  draggedMaterial: DraggedMaterialRef | null;
  pendingMaterialDrop: PendingMaterialDropRef | null;
  sidebarOpen: boolean;
  currentView: "editor" | "calendar" | "mindmap";
  activeFilePath: string | null;
  activeFileContent: LessonData | null;
  activeMindmapContent: MindmapData | null;

  /**
   * Bridge that lets the TopBar call Editor-internal actions (save/preview/print/export)
   * and toggle its side panels. Editor registers these on mount; TopBar consumes them.
   */
  // Subject databases
  subjectDatabases: SubjectDbInfo[];
  setSubjectDatabases: (dbs: SubjectDbInfo[]) => void;

  // Active chat database selection
  activeChatDb: string | null;         // subject name or null
  activeChatGrade: string | null;      // grade name or null
  activeChatTopic: string | null;      // topic name or null
  activeChatFile: string | null;       // source file name or null
  setActiveChatDb: (db: string | null) => void;
  setActiveChatGrade: (grade: string | null) => void;
  setActiveChatTopic: (topic: string | null) => void;
  setActiveChatFile: (file: string | null) => void;

  // Context budget display
  chatContextBudget: ChatContextBudget | null;
  setChatContextBudget: (budget: ChatContextBudget | null) => void;

  /** Timestamp (ms) of the last successful lesson/mindmap save, for the status bar. */
  lastSavedAt: number | null;
  /** Dirty/saving state of the document currently in the editor/mindmap. */
  documentSaveState: "idle" | "dirty" | "saving" | "saved" | "error";
  setDocumentSaveState: (state: AppState["documentSaveState"]) => void;

  /** Transient AI status line for the status bar (never persisted). */
  aiStatusMessage: string | null;
  setAiStatusMessage: (message: string | null) => void;

  editorActions: {
    save: () => void;
    preview: () => void;
    print: () => void;
    export: () => void;
    insertTable: () => void;
    toggleChat: () => void;
    toggleNotes: () => void;
    toggleMethodBank: () => void;
    chatOpen: boolean;
    notesOpen: boolean;
    methodBankOpen: boolean;
    isPdfBusy: boolean;
    aiEnabled: boolean;
  } | null;
  setEditorActions: (actions: AppState["editorActions"]) => void;

  /**
   * Same bridge as editorActions, for the mindmap canvas. MindmapView
   * registers its handlers on mount so the shared TopBar owns the action
   * buttons instead of a second floating toolbar over the canvas.
   */
  mindmapActions: {
    save: () => void;
    preview: () => void;
    print: () => void;
    export: () => void;
    addNode: () => void;
    isPdfBusy: boolean;
  } | null;
  setMindmapActions: (actions: AppState["mindmapActions"]) => void;

  initVault: () => Promise<void>;
  setSidebarOpen: (isOpen: boolean) => void;
  setLessonZoomMode: (mode: "fit" | "fixed") => void;
  setLessonZoomFixed: (zoom: number) => void;
  setLessonFitZoom: (zoom: number) => void;
  setSidebarSearchCollapsed: (collapsed: boolean) => void;
  setExpandedMaterialFolders: (expandedFolders: Record<string, boolean>) => void;
  setExpandedTrashFolders: (expandedFolders: Record<string, boolean>) => void;
  setThemeMode: (mode: ThemeMode) => void;
  setAccentColor: (color: AccentColor) => void;
  setLessonPaperTone: (tone: PaperTone) => void;
  setMindmapPaperTone: (tone: PaperTone) => void;
  setDefaultLessonTableBodyRows: (rows: number) => void;
  setCalendarCollapsed: (collapsed: boolean) => void;
  toggleSectionCollapsed: (section: SidebarSectionKey) => void;
  setDebugMode: (enabled: boolean) => void;
  setShowActionButtonLabels: (enabled: boolean) => void;
  setSubjects: (subjects: SubjectConfig[]) => void;
  setAiEnabled: (enabled: boolean) => void;
  setAiV3ChatModelId: (modelId: string | null) => void;
  setAiV3RewriteModelId: (modelId: string | null) => void;
  setAiV3ContextSize: (size: number | null) => void;
  setAiPersistChats: (enabled: boolean) => void;
  setAiChatHistoryLimit: (limit: number) => void;
  setAiTemperature: (temp: number) => void;
  setAiSystemPrompt: (prompt: string) => void;
  setAiThinkingEnabled: (enabled: boolean) => void;
  setAiTranslateTargetLanguage: (language: string) => void;
  setTrashAutoClearDays: (days: number | null) => void;
  setLanguage: (language: "en" | "de") => void;
  logDebug: (source: string, action: string, detail?: string) => void;
  clearDebugEvents: () => void;
  cleanupOldTrashItems: () => Promise<void>;
  setDraggedMaterial: (material: DraggedMaterialRef | null) => void;
  setPendingMaterialDrop: (drop: PendingMaterialDropRef | null) => void;
  setCurrentView: (view: "editor" | "calendar" | "mindmap") => Promise<void>;
  openVault: () => Promise<void>;
  refreshVault: () => Promise<void>;
  createNewLesson: (plannedDate?: Date, subFolder?: string) => Promise<void>;
  createVaultFolder: (folderName: string, parentPath?: string) => Promise<void>;
  duplicateLesson: (fileName: string) => Promise<void>;
  rescheduleLesson: (fileName: string, plannedDate: Date) => Promise<string | null>;
  reorderCalendarLessons: (orderedRelativePaths: string[]) => Promise<void>;
  setVaultItemOrder: (folderPath: string, orderedItemKeys: string[]) => Promise<void>;
  deleteLesson: (fileName: string) => Promise<void>;
  renameLesson: (oldFileName: string, newName: string) => Promise<void>;
  saveActiveLesson: (
    content: any,
    metadata?: Partial<LessonMetadata>,
    notes?: string,
    options?: SaveLessonOptions,
  ) => Promise<boolean>;
  /**
   * Write a complete lesson payload to an explicit path without touching the
   * active-document state. Used by the Editor's switch/unmount flush, which
   * must persist the outgoing lesson even though the store has already moved
   * to a different active file. `silent` suppresses the failure alert (used
   * by the close flush, where a blocking alert could stall the close).
   */
  saveLessonAtPath: (
    filePath: string,
    lessonData: LessonData,
    options?: { silent?: boolean },
  ) => Promise<boolean>;
  openLesson: (fileName: string) => Promise<void>;
  createNewMindmap: (subFolder?: string) => Promise<void>;
  deleteMindmap: (fileName: string) => Promise<void>;
  renameMindmap: (oldFileName: string, newName: string) => Promise<void>;
  saveActiveMindmap: (nodes: any[], edges: any[]) => Promise<void>;
  /**
   * Write a complete mindmap payload to an explicit path without touching the
   * active-document state. Used by the MindmapView switch/unmount/close
   * flush: those run after the store may already point at a different file,
   * so the flush must target the outgoing path explicitly.
   */
  saveMindmapAtPath: (
    filePath: string,
    nodes: any[],
    edges: any[],
    options?: { silent?: boolean },
  ) => Promise<boolean>;
  openMindmap: (fileName: string) => Promise<void>;
  addMaterialFiles: (targetSubFolder?: string) => Promise<string[]>;
  addMaterialDirectory: (targetSubFolder?: string) => Promise<string | null>;
  deleteMaterialEntry: (relativePath: string, isDirectory: boolean) => Promise<void>;
  renameMaterialEntry: (relativePath: string, newName: string) => Promise<void>;
  // Generic vault path operations (any root: Lesson Plans / Mindmaps / Materials)
  renameVaultPath: (root: VaultRoot, relativePath: string, newName: string) => Promise<void>;
  moveVaultPath: (root: VaultRoot, sourceRelative: string, targetFolderRelative: string) => Promise<void>;
  deleteVaultPath: (root: VaultRoot, relativePath: string, isDirectory: boolean) => Promise<void>;
  duplicateVaultPath: (root: VaultRoot, relativePath: string) => Promise<void>;
  // Recents
  addRecent: (item: Omit<RecentItem, "openedAt">) => void;
  clearRecents: () => void;
  restoreTrashEntry: (relativePath: string, isDirectory: boolean) => Promise<void>;
  permanentlyDeleteTrashEntry: (relativePath: string, isDirectory: boolean) => Promise<void>;
}

const STORE_KEY = "teacherpro-settings.json";
const SETTINGS_BACKUP_DIR = ".teacherpro";
const SETTINGS_BACKUP_FILE = "ui-settings.backup.json";
const TRASH_MANIFEST_FILE = "trash.json";
const SIDEBAR_ORDER_FILE = "sidebar-order.json";
const lessonIdentityRegistry = new LessonIdentityRegistry();

type SidebarOrderMap = Record<string, string[]>;

function parseSidebarOrder(raw: string | null): SidebarOrderMap {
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

async function readSidebarOrder(vaultPath: string): Promise<SidebarOrderMap> {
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

function writeSidebarOrder(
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

async function readTrashManifest(vaultPath: string): Promise<TrashManifest> {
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

function updateTrashManifest(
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
async function registerFsPaths(paths: Array<string | null | undefined>): Promise<void> {
  const cleaned = paths.filter(
    (path): path is string => typeof path === "string" && path.trim().length > 0,
  );

  try {
    await invoke("allow_fs_scopes", { paths: cleaned });
  } catch (error) {
    console.warn("Could not register fs scope", error);
  }
}

async function grantVaultScope(path: string | null): Promise<void> {
  if (path) await invoke("allow_fs_scopes", { paths: [path] });
}

function duplicateLessonText(sourceText: string): string {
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
function remapRecentPaths(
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

function persistRecents(recents: RecentItem[]): void {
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
async function writeTextFileAtomic(path: string, contents: string): Promise<void> {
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
async function backupDocumentBeforeWrite(vaultPath: string, filePath: string): Promise<void> {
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
const sameVaultPath = (a: string, b: string) =>
  a.replace(/\\/g, "/") === b.replace(/\\/g, "/");

const normalizeVaultPath = (path: string) =>
  path.replace(/\\/g, "/").replace(/\/+$/, "");

/**
 * Returns the child-relative suffix when `candidate` is `parent` itself or
 * lives below it, otherwise null. Used to keep the active document bound to a
 * file when its parent folder is renamed, moved or deleted.
 */
function relativePathWithin(candidate: string, parent: string): string | null {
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

function appendRelativePath(base: string, relative: string): string {
  if (!relative) {
    return base;
  }
  const separator = base.includes("\\") ? "\\" : "/";
  return `${base.replace(/[\\/]+$/, "")}${separator}${relative.replace(/\//g, separator)}`;
}

const MIN_DEFAULT_LESSON_TABLE_BODY_ROWS = 1;
const MAX_DEFAULT_LESSON_TABLE_BODY_ROWS = 12;

function clampDefaultLessonTableBodyRows(value: unknown): number {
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

function normalizeBooleanRecord(value: unknown): Record<string, boolean> {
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

const DEFAULT_UI_SETTINGS: UISettings = {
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

function normalizeUiSettings(raw: Partial<UISettings> | null | undefined): UISettings {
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

function applyUiSettingsToState(settings: UISettings): Partial<AppState> {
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

async function writeUiSettingsBackup(vaultPath: string, uiSettings: UISettings): Promise<void> {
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

async function readUiSettingsBackup(vaultPath: string): Promise<Partial<UISettings> | null> {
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

function createTrashName(originalName: string): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return `${stamp}-${originalName}`;
}

function pruneEmptyTrashSections(entries: MaterialEntry[]): MaterialEntry[] {
  const sectionNames = new Set<string>(TRASH_SECTIONS);
  return entries.filter((entry) => !sectionNames.has(entry.name) || entry.children.length > 0);
}

function collectTipTapText(node: unknown, chunks: string[]): void {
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

function buildLessonSearchText(rawLesson: unknown): string {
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

function buildMindmapSearchText(rawMindmap: unknown): string {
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

async function buildLessonSearchIndex(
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

async function buildMindmapSearchIndex(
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

async function relativePathForRoot(
  vaultPath: string,
  root: "Lesson Plans" | "Mindmaps" | "Materials",
  filePath: string,
): Promise<string | null> {
  const rootFolder = await join(vaultPath, root);
  const prefix = rootFolder.replace(/\\/g, "/").replace(/\/+$/, "") + "/";
  const normalized = filePath.replace(/\\/g, "/");
  return normalized.startsWith(prefix) ? normalized.slice(prefix.length) : null;
}

async function buildLessonMetadataIndex(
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

// Serialize settings writes: each persist does a load-modify-save cycle, so
// concurrent calls (rapid slider drags, quick folder toggles) must not
// interleave, or a merged patch can be overwritten by a stale snapshot.
let uiSettingsPersistChain: Promise<void> = Promise.resolve();

function persistUiSettings(patch: Partial<UISettings>): Promise<void> {
  // Nothing may write settings before initVault has loaded the saved store
  // and the vault settings backup. Otherwise a startup setter can replace a
  // portable settings backup with defaults.
  if (!useAppStore.getState().isInitialized) {
    return Promise.resolve();
  }

  const run = uiSettingsPersistChain.then(() => writeUiSettings(patch));
  uiSettingsPersistChain = run.catch((error) => {
    console.warn("Could not persist UI settings", error);
  });
  return run;
}

async function writeUiSettings(patch: Partial<UISettings>): Promise<void> {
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

const byName = (a: { name?: string }, b: { name?: string }) =>
  (a.name || "").localeCompare(b.name || "");

async function readMaterialTree(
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

const extractBaseName = (path: string) => path.split(/[\/\\]/).pop() || path;

async function ensureUniqueTargetPath(targetDirectory: string, fileName: string): Promise<string> {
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

async function copyDirectoryRecursive(sourceDir: string, destinationDir: string): Promise<void> {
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

async function movePathToTrash(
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

function createPlannedForIso(plannedDate: Date): string {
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

function metadataText(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

/**
 * Normalizes lesson metadata on load. Missing fields fall back to empty
 * strings so the editor header always has a stable, editable value.
 */
function normalizeLessonMetadata(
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
function stripLegacyLessonHeading(content: unknown): unknown {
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

function subjectToLessonFileToken(subject: string): string {
  return subject.trim().replace(/[^a-zA-Z0-9\-_ ]/g, "").replace(/\s+/g, "-");
}

function fallbackSubjectFromLessonFileName(fileName: string, subjects: SubjectConfig[]): string {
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

// i18n helpers for non-React code. Only evaluated at action-run time, after the
// store exists, so referencing useAppStore here is safe despite the declaration below.
function tr(key: string, params?: Record<string, string | number>): string {
  return t(useAppStore.getState().language, key, params);
}

function alertT(key: string, params?: Record<string, string | number>): void {
  alert(tr(key, params));
}

/**
 * Flush the currently open document before switching, renaming or deleting
 * the file it lives in. If the write fails, let the user decide whether to
 * continue (and explicitly discard the pending changes) or stay put.
 */
async function flushBeforeDocumentChange(): Promise<boolean> {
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

export const useAppStore = create<AppState>((set, get) => ({
  isInitialized: false,
  vaultPath: null,
  lessonPlans: [],
  mindmaps: [],
  lessonTree: [],
  mindmapTree: [],
  materials: [],
  trashEntries: [],
  recents: (() => {
    try {
      const raw = localStorage.getItem("tp-recents");
      if (raw) return JSON.parse(raw) as RecentItem[];
    } catch {}
    return [];
  })(),
  lessonSearchIndex: {},
  mindmapSearchIndex: {},
  lessonPlannedDateIndex: {},
  lessonCalendarOrderIndex: {},
  vaultItemOrder: {},
  isSearchIndexing: false,
  themeMode: DEFAULT_UI_SETTINGS.themeMode,
  accentColor: DEFAULT_UI_SETTINGS.accentColor,
  lessonPaperTone: DEFAULT_UI_SETTINGS.lessonPaperTone,
  mindmapPaperTone: DEFAULT_UI_SETTINGS.mindmapPaperTone,
  defaultLessonTableBodyRows: DEFAULT_UI_SETTINGS.defaultLessonTableBodyRows,
  sidebarOpen: DEFAULT_UI_SETTINGS.sidebarOpen,
  lessonZoomMode: DEFAULT_UI_SETTINGS.lessonZoomMode,
  lessonZoomFixed: DEFAULT_UI_SETTINGS.lessonZoomFixed,
  lessonFitZoom: 1.0,
  sidebarSearchCollapsed: DEFAULT_UI_SETTINGS.sidebarSearchCollapsed,
  expandedMaterialFolders: DEFAULT_UI_SETTINGS.expandedMaterialFolders,
  expandedTrashFolders: DEFAULT_UI_SETTINGS.expandedTrashFolders,
  calendarCollapsed: DEFAULT_UI_SETTINGS.calendarCollapsed,
  sectionCollapsed: DEFAULT_UI_SETTINGS.sectionCollapsed,
  debugMode: DEFAULT_UI_SETTINGS.debugMode,
  showActionButtonLabels: DEFAULT_UI_SETTINGS.showActionButtonLabels,
  subjects: DEFAULT_UI_SETTINGS.subjects,
  aiEnabled: DEFAULT_UI_SETTINGS.aiEnabled,
  aiV3ChatModelId: DEFAULT_UI_SETTINGS.aiV3ChatModelId,
  aiV3RewriteModelId: DEFAULT_UI_SETTINGS.aiV3RewriteModelId,
  aiV3ContextSize: DEFAULT_UI_SETTINGS.aiV3ContextSize,
  aiPersistChats: DEFAULT_UI_SETTINGS.aiPersistChats,
  aiChatHistoryLimit: DEFAULT_UI_SETTINGS.aiChatHistoryLimit,
  aiTemperature: DEFAULT_UI_SETTINGS.aiTemperature,
  aiSystemPrompt: DEFAULT_UI_SETTINGS.aiSystemPrompt,
  aiThinkingEnabled: DEFAULT_UI_SETTINGS.aiThinkingEnabled,
  aiTranslateTargetLanguage: DEFAULT_UI_SETTINGS.aiTranslateTargetLanguage,
  trashAutoClearDays: DEFAULT_UI_SETTINGS.trashAutoClearDays,
  language: DEFAULT_UI_SETTINGS.language,
  lessonSubjectIndex: {},
  lessonClassIndex: {},
  lessonPeriodIndex: {},
  lessonRoomIndex: {},
  lessonTopicIndex: {},
  debugEvents: [],
  draggedMaterial: null,
  pendingMaterialDrop: null,
  currentView: "editor",
  activeFilePath: null,
  activeFileContent: null,
  activeMindmapContent: null,

  subjectDatabases: [],
  lastSavedAt: null,
  documentSaveState: "idle",
  setDocumentSaveState: (state) => {
    if (get().documentSaveState !== state) {
      set({ documentSaveState: state });
    }
  },
  aiStatusMessage: null,
  activeChatDb: null,
  activeChatGrade: null,
  activeChatTopic: null,
  activeChatFile: null,
  chatContextBudget: null,

  initVault: async () => {
    try {
      const store = await load(STORE_KEY, { autoSave: true, defaults: {} });
      const [savedVault, savedSettings] = await Promise.all([
        store.get<{ path: string }>("vault"),
        store.get<Partial<UISettings>>("uiSettings"),
      ]);

      let vaultScopeGranted = false;
      if (savedVault?.path) {
        try {
          // Tell the Rust side which vault is active BEFORE granting the fs
          // scope: the grant command only accepts paths inside the registered
          // vault, so registration must come first.
          await invoke("register_vault_root", { path: savedVault.path });
          await grantVaultScope(savedVault.path);
          vaultScopeGranted = true;
        } catch (vaultError) {
          console.warn("Saved vault is unavailable:", vaultError);
          await grantVaultScope(null);
        }
      } else {
        await grantVaultScope(null);
      }

      let loadedSettings = savedSettings || null;

      if (!loadedSettings && vaultScopeGranted && savedVault?.path) {
        loadedSettings = await readUiSettingsBackup(savedVault.path);
      }

      const normalizedSettings = normalizeUiSettings(loadedSettings);
      set(applyUiSettingsToState(normalizedSettings));

      if (!savedSettings && loadedSettings) {
        await store.set("uiSettings", normalizedSettings);
        await store.save();
      }
      
      if (vaultScopeGranted && savedVault?.path) {
        try {
          await writeUiSettingsBackup(savedVault.path, normalizedSettings);
        } catch (error) {
          console.warn("Could not refresh settings backup", error);
        }

        set({ vaultPath: savedVault.path });
        await get().refreshVault();
      }
    } catch (e) {
      console.warn("Failed to load vault from store", e);
    } finally {
      set({ isInitialized: true });
    }
  },

  setSidebarOpen: (isOpen) => {
    set({ sidebarOpen: isOpen });
    void persistUiSettings({ sidebarOpen: isOpen });
  },
  setLessonZoomMode: (mode) => {
    set({ lessonZoomMode: mode });
    void persistUiSettings({ lessonZoomMode: mode });
  },
  setLessonZoomFixed: (zoom) => {
    const clamped = Math.max(0.5, Math.min(2.0, zoom));
    set({ lessonZoomMode: "fixed", lessonZoomFixed: clamped });
    void persistUiSettings({ lessonZoomMode: "fixed", lessonZoomFixed: clamped });
  },
  setLessonFitZoom: (zoom) => {
    const clamped = Math.max(0.5, Math.min(2.0, zoom));
    if (Math.abs(get().lessonFitZoom - clamped) >= 0.001) {
      set({ lessonFitZoom: clamped });
    }
  },
  setSidebarSearchCollapsed: (collapsed) => {
    set({ sidebarSearchCollapsed: collapsed });
    void persistUiSettings({ sidebarSearchCollapsed: collapsed });
  },
  setExpandedMaterialFolders: (expandedFolders) => {
    set({ expandedMaterialFolders: expandedFolders });
    void persistUiSettings({ expandedMaterialFolders: expandedFolders });
  },
  setExpandedTrashFolders: (expandedFolders) => {
    set({ expandedTrashFolders: expandedFolders });
    void persistUiSettings({ expandedTrashFolders: expandedFolders });
  },
  setThemeMode: (mode) => {
    set({ themeMode: mode });
    void persistUiSettings({ themeMode: mode });
  },
  setAccentColor: (color) => {
    set({ accentColor: color });
    void persistUiSettings({ accentColor: color });
  },
  setLessonPaperTone: (tone) => {
    void tone;
    set({ lessonPaperTone: "light" });
    void persistUiSettings({ lessonPaperTone: "light" });
  },
  setMindmapPaperTone: (tone) => {
    void tone;
    set({ mindmapPaperTone: "dark" });
    void persistUiSettings({ mindmapPaperTone: "dark" });
  },
  setDefaultLessonTableBodyRows: (rows) => {
    const clampedRows = clampDefaultLessonTableBodyRows(rows);
    set({ defaultLessonTableBodyRows: clampedRows });
    void persistUiSettings({ defaultLessonTableBodyRows: clampedRows });
  },
  setCalendarCollapsed: (collapsed) => {
    set({ calendarCollapsed: collapsed });
    void persistUiSettings({ calendarCollapsed: collapsed });
  },
  toggleSectionCollapsed: (section) => {
    const current = get().sectionCollapsed;
    const next = {
      ...current,
      [section]: !current[section],
    };
    set({ sectionCollapsed: next });
    void persistUiSettings({ sectionCollapsed: next });
  },
  setDebugMode: (enabled) => {
    set({ debugMode: enabled });
    void persistUiSettings({ debugMode: enabled });
  },
  setShowActionButtonLabels: (enabled) => {
    set({ showActionButtonLabels: enabled });
    void persistUiSettings({ showActionButtonLabels: enabled });
  },
  setSubjects: (subjects) => {
    set({ subjects });
    void persistUiSettings({ subjects });
  },
  setAiEnabled: (enabled) => {
    set({ aiEnabled: enabled });
    void persistUiSettings({ aiEnabled: enabled });
  },
  setAiV3ChatModelId: (modelId) => {
    set({ aiV3ChatModelId: modelId });
    void persistUiSettings({ aiV3ChatModelId: modelId });
  },
  setAiV3RewriteModelId: (modelId) => {
    set({ aiV3RewriteModelId: modelId });
    void persistUiSettings({ aiV3RewriteModelId: modelId });
  },
  setAiV3ContextSize: (size) => {
    const normalized = size !== null && AI_CONTEXT_SIZES.includes(size) ? size : null;
    set({ aiV3ContextSize: normalized });
    void persistUiSettings({ aiV3ContextSize: normalized });
  },
  setAiStatusMessage: (message) => {
    set({ aiStatusMessage: message });
  },
  setAiPersistChats: (enabled) => {
    set({ aiPersistChats: enabled });
    void persistUiSettings({ aiPersistChats: enabled });
  },
  setAiChatHistoryLimit: (limit) => {
    set({ aiChatHistoryLimit: limit });
    void persistUiSettings({ aiChatHistoryLimit: limit });
  },
  setAiTemperature: (temp) => {
    set({ aiTemperature: temp });
    void persistUiSettings({ aiTemperature: temp });
  },
  setAiSystemPrompt: (prompt) => {
    set({ aiSystemPrompt: prompt });
    void persistUiSettings({ aiSystemPrompt: prompt });
  },
  setAiThinkingEnabled: (enabled) => {
    set({ aiThinkingEnabled: enabled });
    void persistUiSettings({ aiThinkingEnabled: enabled });
  },
  setAiTranslateTargetLanguage: (language) => {
    set({ aiTranslateTargetLanguage: language });
    void persistUiSettings({ aiTranslateTargetLanguage: language });
  },
  setTrashAutoClearDays: (days) => {
    const validDays = days === null ? null : Math.max(1, Math.floor(days));
    set({ trashAutoClearDays: validDays });
    void persistUiSettings({ trashAutoClearDays: validDays });
  },
  setLanguage: (language) => {
    set({ language });
    void persistUiSettings({ language });
  },

  setSubjectDatabases: (dbs) => {
    set({ subjectDatabases: dbs });
  },
  setActiveChatDb: (db) => {
    set({ activeChatDb: db });
  },
  setActiveChatGrade: (grade) => {
    set({ activeChatGrade: grade });
  },
  setActiveChatTopic: (topic) => {
    set({ activeChatTopic: topic });
  },
  setActiveChatFile: (file) => {
    set({ activeChatFile: file });
  },
  setChatContextBudget: (budget) => {
    set({ chatContextBudget: budget });
  },

  logDebug: (source, action, detail) => {
    const { debugMode } = get();
    if (!debugMode) {
      return;
    }

    const entry: DebugEventEntry = {
      id: Date.now() + Math.floor(Math.random() * 1000),
      timestamp: new Date().toLocaleTimeString(),
      source,
      action,
      detail,
    };

    set((state) => ({
      debugEvents: [entry, ...state.debugEvents].slice(0, 120),
    }));
  },
  clearDebugEvents: () => set({ debugEvents: [] }),
  setDraggedMaterial: (material) => set({ draggedMaterial: material }),
  setPendingMaterialDrop: (drop) => set({ pendingMaterialDrop: drop }),
  setCurrentView: async (view) => {
    if (get().currentView === view) return;
    if (!(await flushBeforeDocumentChange())) return;
    set({ currentView: view });
  },
  editorActions: null,
  setEditorActions: (actions) => set({ editorActions: actions }),

  mindmapActions: null,
  setMindmapActions: (actions) => set({ mindmapActions: actions }),

  openVault: async () => {
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        recursive: true,
        title: tr("dialogs.selectVault"),
      });

      if (selected && typeof selected === "string") {
        if (!(await flushBeforeDocumentChange())) return;
        await uiSettingsPersistChain;
        const previousVault = get().vaultPath;
        try {
          await invoke("register_vault_root", { path: selected });
          await grantVaultScope(selected);
        } catch (error) {
          if (previousVault) {
            await invoke("register_vault_root", { path: previousVault });
          }
          throw error;
        }
        searchIndexBuildVersion += 1;
        set({
          vaultPath: selected, activeFilePath: null, activeFileContent: null,
          activeMindmapContent: null, currentView: "editor", documentSaveState: "idle",
          lastSavedAt: null, lessonPlans: [], mindmaps: [], lessonTree: [], mindmapTree: [],
          materials: [], trashEntries: [], lessonSearchIndex: {}, mindmapSearchIndex: {},
          lessonSubjectIndex: {}, lessonClassIndex: {}, lessonPeriodIndex: {}, lessonRoomIndex: {}, lessonTopicIndex: {}, lessonPlannedDateIndex: {}, lessonCalendarOrderIndex: {},
          vaultItemOrder: {}, isSearchIndexing: false, subjectDatabases: [],
          activeChatDb: null, activeChatGrade: null, activeChatTopic: null, activeChatFile: null,
          chatContextBudget: null, draggedMaterial: null, pendingMaterialDrop: null,
          editorActions: null, mindmapActions: null,
        });
        get().clearRecents();
        
        // Save persistent store
        try {
          const store = await load(STORE_KEY, { autoSave: true, defaults: {} });
          await store.set("vault", { path: selected });

          // Read vault backup first (portable settings from other device)
          const vaultBackup = await readUiSettingsBackup(selected);
          // Read current app store settings (empty on first launch on this device)
          const currentSettings = await store.get<Partial<UISettings>>("uiSettings");

          let mergedSettings: Partial<UISettings>;
          if (currentSettings && Object.keys(currentSettings).length > 0) {
            // Device already has settings — use them as-is
            mergedSettings = currentSettings;
          } else if (vaultBackup) {
            // First launch on this device — take portable settings from vault backup,
            // but keep device-specific AI/model settings at defaults
            const {
              aiV3ChatModelId: _aiV3ChatModelId,
              aiV3RewriteModelId: _aiV3RewriteModelId,
              aiV3ContextSize: _aiV3ContextSize,
              aiEnabled: _aiEnabled,
              aiPersistChats: _aiPersistChats,
              aiChatHistoryLimit: _aiChatHistoryLimit,
              aiTemperature: _aiTemperature,
              aiThinkingEnabled: _aiThinkingEnabled,
              ...portableBackup
            } = vaultBackup;
            mergedSettings = portableBackup;
          } else {
            mergedSettings = {};
          }

          const normalizedSettings = normalizeUiSettings(mergedSettings);
          await store.set("uiSettings", normalizedSettings);
          await store.save();
          set(applyUiSettingsToState(normalizedSettings));

          await writeUiSettingsBackup(selected, normalizedSettings);
        } catch(e) {
          console.error("Could not persist vault path", e);
        }

        await get().refreshVault();
      }
    } catch (error) {
      console.error("Failed to open vault:", error);
      alertT("alerts.openVault", { error: String(error) });
    }
  },

  // Helper function to clean up old trash items based on auto-clear setting
  cleanupOldTrashItems: async () => {
    const { vaultPath, trashAutoClearDays } = get();
    if (!vaultPath || trashAutoClearDays === null) return;

    const trashPath = await join(vaultPath, "Trash");
    const cutoffTime = Date.now() - (trashAutoClearDays * 24 * 60 * 60 * 1000);

    // Age is determined only by the timestamp embedded in the trash entry
    // name. Do not recurse into a trashed folder and judge its children by
    // mtime: a folder moved to the Trash today may contain old files, and
    // those files must not be permanently deleted immediately.
    const removed: Array<{ section: TrashSection; trashName: string }> = [];

    try {
      const sections = await readDir(trashPath);
      for (const section of sections) {
        if (
          !section.isDirectory ||
          !section.name ||
          section.name.startsWith(".") ||
          !(TRASH_SECTIONS as readonly string[]).includes(section.name)
        ) {
          continue;
        }

        const sectionName = section.name as TrashSection;
        const sectionPath = await join(trashPath, sectionName);
        const entries = await readDir(sectionPath);
        for (const entry of entries) {
          if (!entry.name || entry.name.startsWith(".")) {
            continue;
          }
          if (!isTrashEntryExpired(entry.name, cutoffTime)) {
            continue;
          }

          const entryPath = await join(sectionPath, entry.name);
          await remove(entryPath, entry.isDirectory ? { recursive: true } : undefined);
          removed.push({ section: sectionName, trashName: entry.name });
        }
      }
    } catch (error) {
      // Trash may not exist yet on a freshly created vault.
      if (await exists(trashPath)) {
        console.error("Failed to clean up old trash items:", error);
      }
    }

    if (removed.length > 0) {
      try {
        await updateTrashManifest(vaultPath, (manifest) =>
          removed.reduce(
            (current, item) =>
              removeTrashManifestEntry(current, item.section, item.trashName),
            manifest,
          ),
        );
      } catch (error) {
        console.warn("Could not prune trash manifest", error);
      }
    }
  },

  refreshVault: async () => {
    const { vaultPath, trashAutoClearDays, cleanupOldTrashItems } = get();
    if (!vaultPath) return;

    // Clean up old trash items before refreshing
    if (trashAutoClearDays !== null) {
      await cleanupOldTrashItems();
    }

    const folders = ["Lesson Plans", "Mindmaps", "Materials", "Exports", "Trash"];
    
    try {
      // Ensure directory structure
      for (const folder of folders) {
        const folderPath = await join(vaultPath, folder);
        const dirExists = await exists(folderPath);
        if (!dirExists) {
          await mkdir(folderPath, { recursive: true });
        }
      }

      // Read folders
      const lessonPlansPath = await join(vaultPath, "Lesson Plans");
      const lpEntries = await readDir(lessonPlansPath);
      // Only actual files count as lessons — leftover (empty) subject folders must not.
      const lpFiltered = lpEntries.filter(e => !e.name?.startsWith(".") && !e.isDirectory).sort(byName);

      const mindmapsPath = await join(vaultPath, "Mindmaps");
      const mmEntries = await readDir(mindmapsPath);
      const mmFiltered = mmEntries.filter(e => !e.name?.startsWith(".") && !e.isDirectory).sort(byName);

      const materialsPath = await join(vaultPath, "Materials");
      const materialTree = await readMaterialTree(materialsPath);

      const lessonTree = await readMaterialTree(lessonPlansPath);
      const mindmapTree = await readMaterialTree(mindmapsPath);

      const trashPath = await join(vaultPath, "Trash");
      const trashTree = pruneEmptyTrashSections(await readMaterialTree(trashPath));
      const vaultItemOrder = await readSidebarOrder(vaultPath);

      const buildVersion = ++searchIndexBuildVersion;
      
      set({ 
        lessonPlans: lpFiltered,
        mindmaps: mmFiltered,
        lessonTree,
        mindmapTree,
        materials: materialTree,
        trashEntries: trashTree,
        vaultItemOrder,
        isSearchIndexing: true,
      });

      void (async () => {
        try {
          const [nextLessonIndex, nextMindmapIndex, nextMetadataIndex] = await Promise.all([
            buildLessonSearchIndex(vaultPath, lessonTree),
            buildMindmapSearchIndex(vaultPath, mindmapTree),
            buildLessonMetadataIndex(vaultPath, lessonTree),
          ]);

          if (buildVersion !== searchIndexBuildVersion) {
            return;
          }

          set({
            lessonSearchIndex: nextLessonIndex,
            mindmapSearchIndex: nextMindmapIndex,
            lessonSubjectIndex: nextMetadataIndex.subjects,
            lessonClassIndex: nextMetadataIndex.classNames,
            lessonPeriodIndex: nextMetadataIndex.periods,
            lessonRoomIndex: nextMetadataIndex.rooms,
            lessonTopicIndex: nextMetadataIndex.topics,
            lessonPlannedDateIndex: nextMetadataIndex.plannedDates,
            lessonCalendarOrderIndex: nextMetadataIndex.calendarOrders,
            isSearchIndexing: false,
          });
        } catch (indexError) {
          console.warn("Failed to build search index", indexError);
          if (buildVersion === searchIndexBuildVersion) {
            set({ isSearchIndexing: false });
          }
        }
      })();
    } catch (error) {
      console.error("Failed to refresh vault contents:", error);
      set({ isSearchIndexing: false });
    }
  },

  createVaultFolder: async (folderName: string, parentPath?: string) => {
    const { vaultPath } = get();
    if (!vaultPath) return;
    try {
      const trimmed = folderName.trim();
      if (!isValidVaultEntryName(trimmed)) {
        alertT("alerts.invalidFolderName");
        return;
      }
      const base = parentPath
        ? await join(vaultPath, ...parentPath.split("/").filter(Boolean))
        : await join(vaultPath, "Lesson Plans");
      const newFolderPath = await join(base, trimmed);
      if (await exists(newFolderPath)) {
        alertT("alerts.folderExists");
        return;
      }
      await mkdir(newFolderPath, { recursive: true });
      await get().refreshVault();
    } catch (error) {
      console.error("Failed to create folder:", error);
      alertT("alerts.createFolder", { error: String(error) });
    }
  },

  createNewLesson: async (plannedDate?: Date, subFolder?: string) => {
    const { vaultPath } = get();
    if (!vaultPath) return;
    if (!(await flushBeforeDocumentChange())) return;

    try {
      const { language } = get();
      const now = new Date();
      const dateToUse = plannedDate || now;
      const candidateName = language === "de" ? "Stunde.json" : "Lesson.json";
      const lessonPlansFolder = subFolder
        ? await join(vaultPath, "Lesson Plans", ...subFolder.split("/").filter(Boolean))
        : await join(vaultPath, "Lesson Plans");
      // Ensure folder exists
      if (!(await exists(lessonPlansFolder))) {
        await mkdir(lessonPlansFolder, { recursive: true });
      }
      const filePath = await ensureUniqueTargetPath(lessonPlansFolder, candidateName);
      
      const initialContent: LessonData = {
        version: 1,
        id: crypto.randomUUID(),
        metadata: {
          createdAt: now.toISOString(),
          plannedFor: dateToUse.toISOString(),
          subject: "",
          className: "",
          period: "",
          room: "",
          topic: "",
        },
        notes: "",
        content: {
          type: "doc",
          content: [{ type: "paragraph" }],
        }
      };
      
      await writeTextFileAtomic(filePath, JSON.stringify(initialContent, null, 2));
      set({
        activeFilePath: filePath,
        activeFileContent: initialContent,
        currentView: "editor",
      });
      await get().refreshVault();
    } catch (error) {
      console.error("Failed to create new lesson:", error);
      alertT("alerts.createLesson", { error: String(error) });
    }
  },

  duplicateLesson: async (fileName: string) => {
    const { vaultPath, currentView } = get();
    if (!vaultPath) return;
    if (!(await flushBeforeDocumentChange())) return;

    try {
      const lessonPlansFolder = await join(vaultPath, "Lesson Plans");
      const sourcePath = await join(lessonPlansFolder, fileName);

      const stem = fileName.replace(/\.json$/i, "");
      const duplicateBaseName = `${stem} (Copy).json`;
      const destinationPath = await ensureUniqueTargetPath(lessonPlansFolder, duplicateBaseName);
      const duplicatedFileName =
        relativePathWithin(destinationPath, lessonPlansFolder) ?? extractBaseName(destinationPath);

      await enqueueDocumentWrite(async () => {
        const sourceText = await readTextFile(sourcePath);
        await writeTextFileAtomic(destinationPath, duplicateLessonText(sourceText));
      });
      await get().refreshVault();
      // Duplicating from the weekly view should keep the user in the weekly
      // view and simply show the new copy on the same day. From the editor,
      // opening the duplicate is the useful behavior.
      if (currentView !== "calendar") {
        await get().openLesson(duplicatedFileName);
      }
    } catch (error) {
      console.error("Failed to duplicate lesson:", error);
      alertT("alerts.duplicateLesson", { error: String(error) });
    }
  },

  rescheduleLesson: async (fileName: string, plannedDate: Date) => {
    const { vaultPath, lessonSubjectIndex, subjects } = get();
    if (!vaultPath) return null;
    if (!(await flushBeforeDocumentChange())) return null;

    try {
      const lessonPlansFolder = await join(vaultPath, "Lesson Plans");
      const sourcePath = await join(lessonPlansFolder, fileName);
      const nextLessonData = await enqueueDocumentWrite(async () => {
        const sourceText = await readTextFile(sourcePath);
        const rawContent = JSON.parse(sourceText);
        const indexedSubject = lessonSubjectIndex[fileName]?.trim() || "";
        const filenameSubjectFallback = fallbackSubjectFromLessonFileName(fileName, subjects);
        const fallbackSubject = indexedSubject || filenameSubjectFallback;

        let lessonData: LessonData;

        if (rawContent.type === "doc" && !rawContent.version) {
          lessonData = {
            version: 1,
            metadata: {
              createdAt: new Date().toISOString(),
              plannedFor: null,
              subject: fallbackSubject,
              className: "",
              period: "",
              room: "",
              topic: "",
            },
            notes: "",
            content: rawContent,
          };
        } else {
          lessonData = rawContent as LessonData;
          if (typeof lessonData.notes !== "string") {
            lessonData = {
              ...lessonData,
              notes: "",
            };
          }
        }

        const rawMetadata = lessonData.metadata as Partial<LessonMetadata> | undefined;
        const normalizedMetadata = normalizeLessonMetadata(rawMetadata, {
          subjectFallback: fallbackSubject,
        });

        const updatedLessonData: LessonData = {
          ...lessonData,
          metadata: {
            ...normalizedMetadata,
            plannedFor: createPlannedForIso(plannedDate),
          },
        };

        await backupDocumentBeforeWrite(vaultPath, sourcePath);
        await writeTextFileAtomic(
          sourcePath,
          JSON.stringify(updatedLessonData, null, 2),
        );
        return updatedLessonData;
      });

      const currentActivePath = get().activeFilePath;
      if (currentActivePath && sameVaultPath(currentActivePath, sourcePath)) {
        set({ activeFileContent: nextLessonData });
      }

      await get().refreshVault();
      return extractBaseName(sourcePath);
    } catch (error) {
      console.error("Failed to reschedule lesson:", error);
      alertT("alerts.rescheduleLesson", { error: String(error) });
      return null;
    }
  },

  reorderCalendarLessons: async (orderedRelativePaths) => {
    const { vaultPath, activeFilePath } = get();
    if (!vaultPath || orderedRelativePaths.length === 0) return;
    if (!(await flushBeforeDocumentChange())) return;

    const lessonPlansFolder = await join(vaultPath, "Lesson Plans");
    const updates: Record<string, number> = {};
    let activeUpdate: LessonData | null = null;

    try {
      for (let order = 0; order < orderedRelativePaths.length; order += 1) {
        const relativePath = orderedRelativePaths[order];
        if (!relativePath) continue;

        const filePath = await join(
          lessonPlansFolder,
          ...relativePath.split("/").filter(Boolean),
        );
        if (!(await exists(filePath))) continue;

        const parsed = JSON.parse(await readTextFile(filePath)) as LessonData;
        const nextLessonData: LessonData = {
          ...parsed,
          metadata: {
            ...parsed.metadata,
            calendarOrder: order,
          },
        };

        await enqueueDocumentWrite(() =>
          writeTextFileAtomic(filePath, JSON.stringify(nextLessonData, null, 2)),
        );

        updates[relativePath] = order;
        if (activeFilePath && sameVaultPath(activeFilePath, filePath)) {
          activeUpdate = nextLessonData;
        }
      }

      set((state) => ({
        lessonCalendarOrderIndex: {
          ...state.lessonCalendarOrderIndex,
          ...updates,
        },
        ...(activeUpdate ? { activeFileContent: activeUpdate } : {}),
      }));

      // Rebuild the metadata index from disk. This also invalidates any
      // in-flight index build from a just-finished reschedule.
      await get().refreshVault();
    } catch (error) {
      console.error("Failed to reorder calendar lessons:", error);
      alertT("alerts.reorderLessons", { error: String(error) });
    }
  },

  setVaultItemOrder: async (folderPath, orderedItemKeys) => {
    const { vaultPath, vaultItemOrder } = get();
    if (!vaultPath) return;

    const nextOrder = {
      ...vaultItemOrder,
      [folderPath]: orderedItemKeys,
    };
    set({ vaultItemOrder: nextOrder });

    try {
      await writeSidebarOrder(vaultPath, nextOrder);
    } catch (error) {
      console.error("Failed to save sidebar order:", error);
      alertT("alerts.saveSidebarOrder", { error: String(error) });
    }
  },

  deleteLesson: async (fileName: string) => {
    const { vaultPath, activeFilePath } = get();
    if (!vaultPath) return;
    if (!(await flushBeforeDocumentChange())) return;

    try {
      const lessonPlansFolder = await join(vaultPath, "Lesson Plans");
      const filePath = await join(lessonPlansFolder, fileName);
      // Extract just the basename for trash naming (handles nested paths like "Folder/Lesson.json")
      const baseName = fileName.split("/").pop() || fileName;
      const didMove = await enqueueDocumentWrite(() =>
        movePathToTrash(vaultPath, filePath, "Lesson Plans", baseName),
      );

      if (!didMove) {
        console.warn(`Skipped deleting lesson \"${fileName}\" because it no longer exists.`);
      }

      if (activeFilePath && relativePathWithin(activeFilePath, filePath) !== null) {
        set({ activeFilePath: null, activeFileContent: null });
      }
      lessonIdentityRegistry.rebind(filePath, null);

      await get().refreshVault();
    } catch (error) {
      console.error("Failed to delete lesson:", error);
      alertT("alerts.deleteLesson", { error: String(error) });
    }
  },

  renameLesson: async (oldFileName: string, newName: string) => {
    const { vaultPath, activeFilePath } = get();
    if (!vaultPath) return;
    if (!(await flushBeforeDocumentChange())) return;

    try {
      const rawName = newName.trim();
      if (!rawName) return;
      if (!isValidVaultEntryName(rawName)) {
        alertT("alerts.namePathSeparators");
        return;
      }

      const oldSegments = oldFileName.split("/").filter(Boolean);
      const oldBaseName = oldSegments.pop();
      if (!oldBaseName) return;
      const nextBaseName = rawName.toLowerCase().endsWith(".json") ? rawName : `${rawName}.json`;
      const nextFileName = [...oldSegments, nextBaseName].join("/");
      if (nextFileName === oldFileName) return;

      const lessonPlansFolder = await join(vaultPath, "Lesson Plans");
      const oldPath = await join(lessonPlansFolder, ...oldSegments, oldBaseName);
      const newPath = await join(lessonPlansFolder, ...oldSegments, nextBaseName);

      if (await exists(newPath)) {
        alertT("alerts.lessonNameExists");
        return;
      }

      await enqueueDocumentWrite(() => rename(oldPath, newPath));
      lessonIdentityRegistry.rebind(oldPath, newPath);

      const nextRecents = remapRecentPaths(get().recents, "lesson", oldFileName, nextFileName);
      set({ recents: nextRecents });
      persistRecents(nextRecents);

      if (activeFilePath && sameVaultPath(activeFilePath, oldPath)) {
        set({ activeFilePath: newPath });
      }

      await get().refreshVault();
    } catch (error) {
      console.error("Failed to rename lesson:", error);
      alertT("alerts.renameLesson", { error: String(error) });
    }
  },

  saveActiveLesson: async (
    content: any,
    updatedMetadata?: Partial<LessonMetadata>,
    updatedNotes?: string,
    options?: SaveLessonOptions,
  ): Promise<boolean> => {
    const { activeFilePath, activeFileContent, vaultPath } = get();
    if (!activeFilePath || !activeFileContent || !vaultPath) return true;
    const allowRename = options?.allowRename ?? true;

    return enqueueDocumentWrite(async () => {
    try {
      // A queued save can run after an earlier save renamed this lesson.
      // Resolve the path again while the active document is still the same
      // lesson; otherwise keep the captured path so an outgoing flush can
      // never write into a newly opened document.
      const liveState = get();
      const capturedDocumentId = activeFileContent.id;
      const baseFilePath =
        capturedDocumentId &&
        liveState.activeFilePath &&
        liveState.activeFileContent?.id === capturedDocumentId
          ? liveState.activeFilePath
          : activeFilePath;

      const nextNotes =
        typeof updatedNotes === "string"
          ? updatedNotes
          : typeof activeFileContent.notes === "string"
            ? activeFileContent.notes
            : "";

      const newLessonData: LessonData = {
        ...activeFileContent,
        metadata: {
          ...activeFileContent.metadata,
          ...updatedMetadata
        },
        notes: nextNotes,
        content: content
      };

      let savePath = baseFilePath;
      const lessonPlansFolder = await join(vaultPath, "Lesson Plans");
      const currentFileName = baseFilePath.split(/[\/\\]/).pop() || "";

      // Preserve subfolder prefix (e.g. "History/") from the active file path.
      // Compare with normalized separators so this also works on Windows,
      // where join() returns backslash paths.
      const normalizedPrefix =
        lessonPlansFolder.replace(/\\/g, "/").replace(/\/+$/, "") + "/";
      const normalizedActive = baseFilePath.replace(/\\/g, "/");
      const relativeActive = normalizedActive.startsWith(normalizedPrefix)
        ? normalizedActive.slice(normalizedPrefix.length)
        : currentFileName;
      const folderSlash = relativeActive.lastIndexOf("/");
      const folderPrefix = folderSlash >= 0 ? relativeActive.slice(0, folderSlash + 1) : "";

      // Placeholder files ("Stunde", "Lesson-2", legacy Untitled drafts) adopt
      // the first real topic as their filename. After that the name is no
      // longer a placeholder, so later topic edits stay deliberate — changing
      // the file name remains a manual action.
      let renamedFileName: string | null = null;
      const topicStem = sanitizeLessonFileStem(newLessonData.metadata.topic || "");
      if (allowRename && topicStem && isPlaceholderLessonFileName(currentFileName)) {
        renamedFileName = `${folderPrefix}${topicStem}.json`;
      } else if (allowRename && currentFileName.startsWith("Untitled-Lesson")) {
        const dateStr = newLessonData.metadata.plannedFor
          ? newLessonData.metadata.plannedFor.split("T")[0]
          : newLessonData.metadata.createdAt.split("T")[0];
        const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
        renamedFileName = `${folderPrefix}Lesson-${dateStr}-${id}.json`;
      }

      // Never recreate a file the user deleted or moved while this save was
      // queued. saveLessonAtPath already had this guard; the autosave path
      // used by the editor did not.
      if (!(await exists(savePath))) {
        console.warn("Lesson no longer exists; refusing to recreate it:", savePath);
        return false;
      }

      await backupDocumentBeforeWrite(vaultPath, savePath);
      await writeTextFileAtomic(savePath, JSON.stringify(newLessonData, null, 2));

      // Rename only after the write succeeded, so a failed rename can never
      // leave the document at a path the store does not know about.
      if (renamedFileName) {
        const requestedPath = await join(lessonPlansFolder, renamedFileName);
        if (!sameVaultPath(requestedPath, savePath)) {
          const targetPath = (await exists(requestedPath))
            ? await ensureUniqueTargetPath(lessonPlansFolder, renamedFileName)
            : requestedPath;
          try {
            const previousPath = savePath;
            await rename(previousPath, targetPath);
            savePath = targetPath;
            lessonIdentityRegistry.rebind(previousPath, targetPath);
          } catch (renameError) {
            console.error("Rename failed, keeping the saved filename", renameError);
          }
        }
      }

      // Only touch the active-document state if the user is still on this
      // lesson — an in-flight autosave must never clobber a newly opened file.
      const currentActivePath = get().activeFilePath;
      const stillOnLesson = !!currentActivePath && (
        sameVaultPath(currentActivePath, baseFilePath) ||
        sameVaultPath(currentActivePath, savePath)
      );
      if (stillOnLesson) {
        set({ activeFileContent: newLessonData, activeFilePath: savePath });
      }

      const renamed = !sameVaultPath(savePath, baseFilePath);
      if (renamed) {
        const previousRelativePath = folderPrefix + currentFileName;
        const nextRelativePath = folderPrefix + (extractBaseName(savePath) || "");
        if (nextRelativePath !== previousRelativePath) {
          const nextRecents = remapRecentPaths(
            get().recents,
            "lesson",
            previousRelativePath,
            nextRelativePath,
          );
          set({ recents: nextRecents });
          persistRecents(nextRecents);
        }
      }

      // Same-path saves only change one file's content: patch the search
      // indexes directly instead of rescanning the whole vault. Renames
      // change the tree, so they still get a full refresh.
      if (!renamed) {
        const relativeKey = folderPrefix + (extractBaseName(savePath) || "");
        set((state) => ({
          lessonSearchIndex: relativeKey
            ? { ...state.lessonSearchIndex, [relativeKey]: buildLessonSearchText(newLessonData) }
            : state.lessonSearchIndex,
          lessonSubjectIndex:
            relativeKey && state.lessonSubjectIndex[relativeKey] !== undefined
              ? { ...state.lessonSubjectIndex, [relativeKey]: newLessonData.metadata.subject || "" }
              : state.lessonSubjectIndex,
          lessonClassIndex:
            relativeKey && state.lessonClassIndex[relativeKey] !== undefined
              ? { ...state.lessonClassIndex, [relativeKey]: newLessonData.metadata.className || "" }
              : state.lessonClassIndex,
          lessonPeriodIndex:
            relativeKey && state.lessonPeriodIndex[relativeKey] !== undefined
              ? { ...state.lessonPeriodIndex, [relativeKey]: newLessonData.metadata.period || "" }
              : state.lessonPeriodIndex,
          lessonRoomIndex:
            relativeKey && state.lessonRoomIndex[relativeKey] !== undefined
              ? { ...state.lessonRoomIndex, [relativeKey]: newLessonData.metadata.room || "" }
              : state.lessonRoomIndex,
          lessonTopicIndex:
            relativeKey && state.lessonTopicIndex[relativeKey] !== undefined
              ? { ...state.lessonTopicIndex, [relativeKey]: newLessonData.metadata.topic || "" }
              : state.lessonTopicIndex,
          lessonPlannedDateIndex: relativeKey
            ? {
                ...state.lessonPlannedDateIndex,
                [relativeKey]: newLessonData.metadata.plannedFor || null,
              }
            : state.lessonPlannedDateIndex,
        }));
      } else {
        await get().refreshVault();
      }
      set({ lastSavedAt: Date.now() });
      return true;
    } catch (error) {
      console.error("Failed to save lesson:", error);
      alertT("alerts.saveLesson", { error: String(error) });
      return false;
    }
    });
  },

  saveLessonAtPath: async (
    filePath: string,
    lessonData: LessonData,
    options?: { silent?: boolean },
  ): Promise<boolean> => {
    const { vaultPath } = get();
    if (!vaultPath || !filePath) return false;

    return enqueueDocumentWrite(async () => {
    try {
      // The outgoing lesson may have been deleted or renamed in the meantime —
      // never resurrect a file the user got rid of.
      if (!(await exists(filePath))) {
        return false;
      }

      await backupDocumentBeforeWrite(vaultPath, filePath);
      await writeTextFileAtomic(filePath, JSON.stringify(lessonData, null, 2));

      // Patch the search indexes when the flushed path lives in Lesson Plans.
      const lessonPlansFolder = await join(vaultPath, "Lesson Plans");
      const normalizedPrefix =
        lessonPlansFolder.replace(/\\/g, "/").replace(/\/+$/, "") + "/";
      const normalizedPath = filePath.replace(/\\/g, "/");
      if (normalizedPath.startsWith(normalizedPrefix)) {
        const relativeKey = normalizedPath.slice(normalizedPrefix.length);
        set((state) => ({
          lessonSearchIndex: relativeKey
            ? { ...state.lessonSearchIndex, [relativeKey]: buildLessonSearchText(lessonData) }
            : state.lessonSearchIndex,
          lessonSubjectIndex: state.lessonSubjectIndex[relativeKey] !== undefined
            ? { ...state.lessonSubjectIndex, [relativeKey]: lessonData.metadata?.subject || "" }
            : state.lessonSubjectIndex,
          lessonClassIndex: state.lessonClassIndex[relativeKey] !== undefined
            ? { ...state.lessonClassIndex, [relativeKey]: lessonData.metadata?.className || "" }
            : state.lessonClassIndex,
          lessonPeriodIndex: state.lessonPeriodIndex[relativeKey] !== undefined
            ? { ...state.lessonPeriodIndex, [relativeKey]: lessonData.metadata?.period || "" }
            : state.lessonPeriodIndex,
          lessonRoomIndex: state.lessonRoomIndex[relativeKey] !== undefined
            ? { ...state.lessonRoomIndex, [relativeKey]: lessonData.metadata?.room || "" }
            : state.lessonRoomIndex,
          lessonTopicIndex: state.lessonTopicIndex[relativeKey] !== undefined
            ? { ...state.lessonTopicIndex, [relativeKey]: lessonData.metadata?.topic || "" }
            : state.lessonTopicIndex,
          lessonPlannedDateIndex: {
            ...state.lessonPlannedDateIndex,
            [relativeKey]: lessonData.metadata?.plannedFor || null,
          },
        }));
      }

      // Echo the saved snapshot back to the store. The unmount/switch flush
      // writes through this path, so without this the editor can remount from
      // an older activeFileContent and overwrite the freshly saved text.
      const currentActivePath = get().activeFilePath;
      if (currentActivePath && sameVaultPath(currentActivePath, filePath)) {
        set({ activeFileContent: lessonData });
      }
      set({ lastSavedAt: Date.now() });
      return true;
    } catch (error) {
      console.error("Failed to flush lesson save:", error);
      if (!options?.silent) {
        alertT("alerts.saveLesson", { error: String(error) });
      }
      return false;
    }
    });
  },

  openLesson: async (fileName: string) => {
    const { vaultPath } = get();
    if (!vaultPath) return;
    if (!(await flushBeforeDocumentChange())) return;

    try {
      const parts = fileName.split("/").filter(Boolean);
      const filePath = await join(vaultPath, "Lesson Plans", ...parts);
      const text = await readTextFile(filePath);
      get().addRecent({ type: "lesson", relativePath: fileName });
      
      if (fileName.toLowerCase().endsWith('.json')) {
        const rawContent = JSON.parse(text);
        let lessonData: LessonData;
        
        if (rawContent.type === "doc" && !rawContent.version) {
          lessonData = {
            version: 1,
            metadata: {
              createdAt: new Date().toISOString(),
              plannedFor: null,
              subject: "",
              className: "",
              period: "",
              room: "",
              topic: "",
            },
            notes: "",
            content: rawContent
          };
        } else {
          const rawLesson = rawContent as Partial<LessonData>;
          const rawMetadata = (rawLesson.metadata ?? {}) as Partial<LessonMetadata>;
          lessonData = {
            ...(rawLesson as LessonData),
            version: 1,
            metadata: normalizeLessonMetadata(rawMetadata),
            notes: typeof rawLesson.notes === "string" ? rawLesson.notes : "",
            content: stripLegacyLessonHeading(rawLesson.content ?? { type: "doc", content: [] }),
          };
        }

        set({
          activeFilePath: filePath,
          activeFileContent: lessonIdentityRegistry.identify(filePath, lessonData),
          currentView: "editor",
        });
      }
    } catch (error) {
      console.error("Failed to open lesson:", error);
    }
  },

  createNewMindmap: async (subFolder?: string) => {
    const { vaultPath } = get();
    if (!vaultPath) return;
    if (!(await flushBeforeDocumentChange())) return;

    try {
      const candidateName = "Mindmap.json";
      const mindmapsFolder = subFolder
        ? await join(vaultPath, "Mindmaps", ...subFolder.split("/").filter(Boolean))
        : await join(vaultPath, "Mindmaps");
      if (!(await exists(mindmapsFolder))) {
        await mkdir(mindmapsFolder, { recursive: true });
      }
      const filePath = await ensureUniqueTargetPath(mindmapsFolder, candidateName);
      
      const initialContent: MindmapData = {
        version: 1,
        nodes: [
          {
            id: '1',
            data: { label: 'New Brainstorm' },
            position: { x: 250, y: 150 },
            style: { background: '#2d86a5', color: 'white', border: 'none', borderRadius: '8px', padding: '10px 20px', fontWeight: 'bold' }
          }
        ],
        edges: []
      };
      
      await writeTextFileAtomic(filePath, JSON.stringify(initialContent, null, 2));
      set({ activeFilePath: filePath, activeMindmapContent: initialContent, currentView: "mindmap" });
      await get().refreshVault();
    } catch (error) {
      console.error("Failed to create mindmap:", error);
      alertT("alerts.createMindmap", { error: String(error) });
    }
  },

  deleteMindmap: async (fileName: string) => {
    const { vaultPath, activeFilePath } = get();
    if (!vaultPath) return;
    if (!(await flushBeforeDocumentChange())) return;

    try {
      const mindmapsFolder = await join(vaultPath, "Mindmaps");
      const filePath = await join(mindmapsFolder, fileName);
      // Extract just the basename for trash naming (handles nested paths like "Folder/Mindmap.json")
      const baseName = fileName.split("/").pop() || fileName;
      await enqueueDocumentWrite(() =>
        movePathToTrash(vaultPath, filePath, "Mindmaps", baseName),
      );

      if (activeFilePath && relativePathWithin(activeFilePath, filePath) !== null) {
        set({ activeFilePath: null, activeMindmapContent: null });
      }

      await get().refreshVault();
    } catch (error) {
      console.error("Failed to delete mindmap:", error);
      alertT("alerts.deleteMindmap", { error: String(error) });
    }
  },

  renameMindmap: async (oldFileName: string, newName: string) => {
    const { vaultPath, activeFilePath } = get();
    if (!vaultPath) return;
    if (!(await flushBeforeDocumentChange())) return;

    try {
      const rawName = newName.trim();
      if (!rawName) return;
      if (!isValidVaultEntryName(rawName)) {
        alertT("alerts.namePathSeparators");
        return;
      }

      const oldSegments = oldFileName.split("/").filter(Boolean);
      const oldBaseName = oldSegments.pop();
      if (!oldBaseName) return;
      const nextBaseName = rawName.toLowerCase().endsWith(".json") ? rawName : `${rawName}.json`;
      const nextFileName = [...oldSegments, nextBaseName].join("/");
      if (nextFileName === oldFileName) return;

      const mindmapsFolder = await join(vaultPath, "Mindmaps");
      const oldPath = await join(mindmapsFolder, ...oldSegments, oldBaseName);
      const newPath = await join(mindmapsFolder, ...oldSegments, nextBaseName);

      if (await exists(newPath)) {
        alertT("alerts.mindmapNameExists");
        return;
      }

      await enqueueDocumentWrite(() => rename(oldPath, newPath));

      if (activeFilePath && sameVaultPath(activeFilePath, oldPath)) {
        set({ activeFilePath: newPath });
      }

      await get().refreshVault();
    } catch (error) {
      console.error("Failed to rename mindmap:", error);
      alertT("alerts.renameMindmap", { error: String(error) });
    }
  },

  saveActiveMindmap: async (nodes: any[], edges: any[]) => {
    const { activeFilePath, vaultPath } = get();
    if (!activeFilePath || !vaultPath) return;

    return enqueueDocumentWrite(async () => {
    try {
      if (!(await exists(activeFilePath))) {
        console.warn("Mindmap no longer exists; refusing to recreate it:", activeFilePath);
        return;
      }

      const newMindmapData: MindmapData = {
        version: 1,
        nodes,
        edges
      };

      await backupDocumentBeforeWrite(vaultPath, activeFilePath);
      await writeTextFileAtomic(activeFilePath, JSON.stringify(newMindmapData, null, 2));

      const relativeKey = await relativePathForRoot(
        vaultPath,
        "Mindmaps",
        activeFilePath,
      );
      if (relativeKey) {
        set((state) => ({
          mindmapSearchIndex: {
            ...state.mindmapSearchIndex,
            [relativeKey]: buildMindmapSearchText(newMindmapData),
          },
        }));
      }

      // Only update the active-document state if the user is still on this
      // mindmap - an in-flight save must never clobber a newly opened file.
      const currentActivePath = get().activeFilePath;
      if (currentActivePath && sameVaultPath(currentActivePath, activeFilePath)) {
        set({ activeMindmapContent: newMindmapData });
      }
      set({ lastSavedAt: Date.now() });
    } catch (error) {
      console.error("Failed to save mindmap:", error);
      alertT("alerts.saveMindmap", { error: String(error) });
    }
    });
  },

  saveMindmapAtPath: async (
    filePath: string,
    nodes: any[],
    edges: any[],
    options?: { silent?: boolean },
  ): Promise<boolean> => {
    const { vaultPath } = get();
    if (!vaultPath || !filePath) return false;

    return enqueueDocumentWrite(async () => {
    try {
      // The outgoing mindmap may have been deleted or renamed in the meantime
      // — never resurrect a file the user got rid of.
      if (!(await exists(filePath))) {
        return false;
      }

      const nextMindmapData: MindmapData = { version: 1, nodes, edges };
      await backupDocumentBeforeWrite(vaultPath, filePath);
      await writeTextFileAtomic(
        filePath,
        JSON.stringify(nextMindmapData, null, 2),
      );

      const relativeKey = await relativePathForRoot(vaultPath, "Mindmaps", filePath);
      if (relativeKey) {
        set((state) => ({
          mindmapSearchIndex: {
            ...state.mindmapSearchIndex,
            [relativeKey]: buildMindmapSearchText(nextMindmapData),
          },
        }));
      }

      // Echo the saved graph back only if the user is still on this mindmap -
      // an in-flight flush must never clobber a newly opened file.
      const currentActivePath = get().activeFilePath;
      if (currentActivePath && sameVaultPath(currentActivePath, filePath)) {
        set({ activeMindmapContent: nextMindmapData });
      }
      set({ lastSavedAt: Date.now() });
      return true;
    } catch (error) {
      console.error("Failed to flush mindmap save:", error);
      if (!options?.silent) {
        alertT("alerts.saveMindmap", { error: String(error) });
      }
      return false;
    }
    });
  },

  openMindmap: async (fileName: string) => {
    const { vaultPath } = get();
    if (!vaultPath) return;
    if (!(await flushBeforeDocumentChange())) return;

    try {
      const parts = fileName.split("/").filter(Boolean);
      const filePath = await join(vaultPath, "Mindmaps", ...parts);
      const text = await readTextFile(filePath);
      get().addRecent({ type: "mindmap", relativePath: fileName });
      
      if (fileName.toLowerCase().endsWith('.json')) {
        const content = JSON.parse(text) as MindmapData;
        set({ activeFilePath: filePath, activeMindmapContent: content, currentView: "mindmap" });
      }
    } catch (error) {
      console.error("Failed to open mindmap:", error);
    }
  },

  addMaterialFiles: async (targetSubFolder) => {
    const { vaultPath } = get();
    if (!vaultPath) return [];

    try {
      const selected = await open({
        multiple: true,
        directory: false,
        title: tr("dialogs.selectMaterialFiles"),
      });

      if (!selected) {
        return [];
      }

      const selectedFiles = Array.isArray(selected) ? selected : [selected];
      await registerFsPaths(selectedFiles);
      const subSegs = (targetSubFolder || "").split("/").filter(Boolean);
      const materialsFolder = subSegs.length > 0
        ? await join(vaultPath, "Materials", ...subSegs)
        : await join(vaultPath, "Materials");
      if (!(await exists(materialsFolder))) {
        await mkdir(materialsFolder, { recursive: true });
      }
      const importedRelativePaths: string[] = [];

      for (const sourceFile of selectedFiles) {
        const fileName = extractBaseName(sourceFile);
        const destinationPath = await ensureUniqueTargetPath(materialsFolder, fileName);
        await copyFile(sourceFile, destinationPath);
        importedRelativePaths.push(extractBaseName(destinationPath));
      }

      await get().refreshVault();
      return importedRelativePaths;
    } catch (error) {
      console.error("Failed to import material files:", error);
      alertT("alerts.importFiles", { error: String(error) });
      return [];
    }
  },

  addMaterialDirectory: async (targetSubFolder) => {
    const { vaultPath } = get();
    if (!vaultPath) return null;

    try {
      const selected = await open({
        multiple: false,
        directory: true,
        recursive: true,
        title: tr("dialogs.selectMaterialFolder"),
      });

      if (!selected || typeof selected !== "string") {
        return null;
      }

      await registerFsPaths([selected]);
      const subSegs = (targetSubFolder || "").split("/").filter(Boolean);
      const materialsFolder = subSegs.length > 0
        ? await join(vaultPath, "Materials", ...subSegs)
        : await join(vaultPath, "Materials");
      if (!(await exists(materialsFolder))) {
        await mkdir(materialsFolder, { recursive: true });
      }
      const folderName = extractBaseName(selected);
      const destinationPath = await ensureUniqueTargetPath(materialsFolder, folderName);
      // Importing a folder into itself (the vault, Materials, or an ancestor)
      // would make the recursive copy rediscover its own destination and grow
      // until the path limit is hit.
      if (relativePathWithin(destinationPath, selected) !== null) {
        alertT("alerts.importFolder", { error: tr("alerts.moveIntoItself") });
        return null;
      }
      await copyDirectoryRecursive(selected, destinationPath);

      await get().refreshVault();
      return extractBaseName(destinationPath);
    } catch (error) {
      console.error("Failed to import material directory:", error);
      alertT("alerts.importFolder", { error: String(error) });
      return null;
    }
  },

  deleteMaterialEntry: async (relativePath: string, isDirectory: boolean) => {
    const { vaultPath } = get();
    if (!vaultPath) return;

    try {
      const pathSegments = relativePath.split("/").filter(Boolean);
      const targetPath = await join(vaultPath, "Materials", ...pathSegments);
      const entryName = pathSegments[pathSegments.length - 1] || "material";
      const trashEntryName = isDirectory ? `folder-${entryName}` : `file-${entryName}`;
      await movePathToTrash(
        vaultPath,
        targetPath,
        "Materials",
        trashEntryName,
        isDirectory,
      );
      await get().refreshVault();
    } catch (error) {
      console.error("Failed to delete material entry:", error);
      alertT("alerts.deleteMaterial", { error: String(error) });
    }
  },

  renameMaterialEntry: async (relativePath: string, newName: string) => {
    const { vaultPath } = get();
    if (!vaultPath) return;

    try {
      const trimmed = newName.trim();
      if (!trimmed) return;
      if (!isValidVaultEntryName(trimmed)) {
        alertT("alerts.namePathSeparators");
        return;
      }

      const sourceSegments = relativePath.split("/").filter(Boolean);
      if (sourceSegments.length === 0) return;

      const sourceName = sourceSegments[sourceSegments.length - 1];
      if (sourceName === trimmed) return;

      const parentSegments = sourceSegments.slice(0, -1);
      const sourcePath = await join(vaultPath, "Materials", ...sourceSegments);
      const targetPath = await join(vaultPath, "Materials", ...parentSegments, trimmed);

      if (await exists(targetPath)) {
        alertT("alerts.materialNameExists");
        return;
      }

      await rename(sourcePath, targetPath);
      await get().refreshVault();
    } catch (error) {
      console.error("Failed to rename material entry:", error);
      alertT("alerts.renameMaterial", { error: String(error) });
    }
  },

  restoreTrashEntry: async (relativePath: string, _isDirectory: boolean) => {
    const { vaultPath } = get();
    if (!vaultPath) return;

    try {
      const pathSegments = relativePath.split("/").filter(Boolean);
      if (pathSegments.length < 2) {
        alertT("alerts.restoreTrash");
        return;
      }

      const sectionName = pathSegments[0];
      if (!(TRASH_SECTIONS as readonly string[]).includes(sectionName)) {
        alertT("alerts.unknownTrashSection");
        return;
      }
      const section = sectionName as TrashSection;

      const trashSourcePath = await join(vaultPath, "Trash", ...pathSegments);
      const trashName = pathSegments[pathSegments.length - 1];
      const manifest = await readTrashManifest(vaultPath);
      const manifestEntry = findTrashManifestEntry(manifest, section, trashName);

      let restoredName = stripTrashEntryName(trashName, section);
      let destinationRoot = await join(vaultPath, section);

      const originalRelativePath = manifestEntry?.originalRelativePath.trim();
      if (originalRelativePath) {
        const originalSegments = originalRelativePath.split("/").filter(Boolean);
        const originalBaseName = originalSegments.pop();
        if (originalBaseName) {
          restoredName = originalBaseName;
        }

        if (originalSegments.length > 0) {
          const originalParentPath = await join(
            vaultPath,
            section,
            ...originalSegments,
          );
          if (await exists(originalParentPath)) {
            destinationRoot = originalParentPath;
          }
        }
      }

      const destinationPath = await ensureUniqueTargetPath(
        destinationRoot,
        restoredName,
      );
      await rename(trashSourcePath, destinationPath);

      if (manifestEntry) {
        try {
          await updateTrashManifest(vaultPath, (current) =>
            removeTrashManifestEntry(current, section, trashName),
          );
        } catch (error) {
          console.warn("Could not update trash manifest after restore", error);
        }
      }

      await get().refreshVault();
    } catch (error) {
      console.error("Failed to restore trash entry:", error);
      alertT("alerts.restoreTrashError", { error: String(error) });
    }
  },

  permanentlyDeleteTrashEntry: async (relativePath: string, isDirectory: boolean) => {
    const { vaultPath } = get();
    if (!vaultPath) return;

    try {
      const pathSegments = relativePath.split("/").filter(Boolean);
      const trashTargetPath = await join(vaultPath, "Trash", ...pathSegments);
      await remove(trashTargetPath, isDirectory ? { recursive: true } : undefined);

      const sectionName = pathSegments[0];
      if (
        pathSegments.length >= 2 &&
        (TRASH_SECTIONS as readonly string[]).includes(sectionName)
      ) {
        const section = sectionName as TrashSection;
        const trashName = pathSegments[pathSegments.length - 1];
        try {
          await updateTrashManifest(vaultPath, (manifest) =>
            removeTrashManifestEntry(manifest, section, trashName),
          );
        } catch (error) {
          console.warn("Could not update trash manifest after permanent delete", error);
        }
      }

      await get().refreshVault();
    } catch (error) {
      console.error("Failed to permanently delete trash entry:", error);
      alertT("alerts.deleteTrashError", { error: String(error) });
    }
  },

  // ===== Generic vault path operations =====
  renameVaultPath: async (root, relativePath, newName) => {
    const { vaultPath, activeFilePath } = get();
    if (!vaultPath) return;
    if (!(await flushBeforeDocumentChange())) return;
    try {
      const trimmed = newName.trim();
      if (!isValidVaultEntryName(trimmed)) {
        alertT("alerts.nameEmptyOrSeparators");
        return;
      }
      const segs = relativePath.split("/").filter(Boolean);
      if (segs.length === 0) return;
      const isJson = segs[segs.length - 1].toLowerCase().endsWith(".json");
      const finalName = isJson && !trimmed.toLowerCase().endsWith(".json") ? `${trimmed}.json` : trimmed;
      const parentSegs = segs.slice(0, -1);
      const oldPath = await join(vaultPath, root, ...segs);
      const newPath = await join(vaultPath, root, ...parentSegs, finalName);
      if (oldPath === newPath) return;
      // The unified folder may exist in only some roots. A root that does not
      // contain the source must be skipped before checking the destination;
      // otherwise an unrelated folder with the target name in that root
      // produces a misleading "already exists" alert.
      if (!(await exists(oldPath))) return;
      if (await exists(newPath)) {
        alertT("alerts.itemNameExistsInRoot", { name: finalName, root });
        return;
      }

      const activeRelative = activeFilePath
        ? relativePathWithin(activeFilePath, oldPath)
        : null;

      await enqueueDocumentWrite(() => rename(oldPath, newPath));
      if (activeRelative !== null) {
        set({ activeFilePath: appendRelativePath(newPath, activeRelative) });
      }
      if (root === "Lesson Plans") lessonIdentityRegistry.rebind(oldPath, newPath);

      const newRelativePath = [...parentSegs, finalName].join("/");
      const nextRecents = remapRecentPaths(
        get().recents,
        root === "Lesson Plans" ? "lesson" : "mindmap",
        relativePath,
        newRelativePath,
      );
      set({ recents: nextRecents });
      persistRecents(nextRecents);

      await get().refreshVault();
    } catch (error) {
      console.error("Failed to rename vault path:", error);
      alertT("alerts.renameError", { error: String(error) });
    }
  },

  moveVaultPath: async (root, sourceRelative, targetFolderRelative) => {
    const { vaultPath, activeFilePath } = get();
    if (!vaultPath) return;
    if (!(await flushBeforeDocumentChange())) return;
    try {
      const srcSegs = sourceRelative.split("/").filter(Boolean);
      if (srcSegs.length === 0) return;
      const itemName = srcSegs[srcSegs.length - 1];
      const targetSegs = targetFolderRelative.split("/").filter(Boolean);
      const sourcePath = await join(vaultPath, root, ...srcSegs);
      const targetFolderPath = targetSegs.length === 0
        ? await join(vaultPath, root)
        : await join(vaultPath, root, ...targetSegs);

      // Prevent moving a folder into itself or its descendant
      const sourcePrefix = srcSegs.join("/");
      const targetJoined = targetSegs.join("/");
      if (targetJoined === sourcePrefix || targetJoined.startsWith(sourcePrefix + "/")) {
        alertT("alerts.moveIntoItself");
        return;
      }
      // No-op if already in target folder
      if (srcSegs.slice(0, -1).join("/") === targetJoined) return;

      if (!(await exists(targetFolderPath))) {
        await mkdir(targetFolderPath, { recursive: true });
      }
      const newPath = await ensureUniqueTargetPath(targetFolderPath, itemName);
      const activeRelative = activeFilePath
        ? relativePathWithin(activeFilePath, sourcePath)
        : null;

      await enqueueDocumentWrite(() => rename(sourcePath, newPath));
      if (root === "Lesson Plans") lessonIdentityRegistry.rebind(sourcePath, newPath);
      if (activeRelative !== null) {
        set({ activeFilePath: appendRelativePath(newPath, activeRelative) });
      }

      const newRelativePath = [...targetSegs, itemName].join("/");
      const nextRecents = remapRecentPaths(
        get().recents,
        root === "Lesson Plans" ? "lesson" : "mindmap",
        sourceRelative,
        newRelativePath,
      );
      set({ recents: nextRecents });
      persistRecents(nextRecents);

      await get().refreshVault();
    } catch (error) {
      console.error("Failed to move vault path:", error);
      alertT("alerts.moveError", { error: String(error) });
    }
  },

  deleteVaultPath: async (root, relativePath, isDirectory) => {
    const { vaultPath, activeFilePath } = get();
    if (!vaultPath) return;
    if (!(await flushBeforeDocumentChange())) return;
    try {
      const segs = relativePath.split("/").filter(Boolean);
      if (segs.length === 0) return;
      const sourcePath = await join(vaultPath, root, ...segs);
      const originalName = segs[segs.length - 1];
      const trashSection = root === "Materials" ? "Materials" : root;
      const moved = await enqueueDocumentWrite(() =>
        movePathToTrash(
          vaultPath,
          sourcePath,
          trashSection,
          originalName,
          isDirectory,
        ),
      );
      if (!moved) {
        // Fallback hard delete if not in vault anymore
        await enqueueDocumentWrite(async () => {
          try {
            await remove(sourcePath, isDirectory ? { recursive: true } : undefined);
          } catch {
            // The item is already gone; nothing else to clean up.
          }
        });
      }
      if (activeFilePath && relativePathWithin(activeFilePath, sourcePath) !== null) {
        set({ activeFilePath: null, activeFileContent: null, activeMindmapContent: null });
      }
      if (root === "Lesson Plans") lessonIdentityRegistry.rebind(sourcePath, null);
      await get().refreshVault();
    } catch (error) {
      console.error("Failed to delete vault path:", error);
      alertT("alerts.deleteError", { error: String(error) });
    }
  },

  duplicateVaultPath: async (root, relativePath) => {
    const { vaultPath } = get();
    if (!vaultPath) return;
    if (!(await flushBeforeDocumentChange())) return;
    try {
      const segs = relativePath.split("/").filter(Boolean);
      if (segs.length === 0) return;
      const itemName = segs[segs.length - 1];
      const sourcePath = await join(vaultPath, root, ...segs);
      const parentPath = segs.length === 1
        ? await join(vaultPath, root)
        : await join(vaultPath, root, ...segs.slice(0, -1));

      // Build a "copy" name
      const dotIdx = itemName.lastIndexOf(".");
      const stem = dotIdx > 0 ? itemName.substring(0, dotIdx) : itemName;
      const ext = dotIdx > 0 ? itemName.substring(dotIdx) : "";
      const candidateName = `${stem} copy${ext}`;
      const destinationPath = await ensureUniqueTargetPath(parentPath, candidateName);

      await enqueueDocumentWrite(async () => {
        if (root === "Lesson Plans" && itemName.toLowerCase().endsWith(".json")) {
          await writeTextFileAtomic(destinationPath, duplicateLessonText(await readTextFile(sourcePath)));
        } else {
          // Keep binary materials byte-for-byte intact.
          await copyFile(sourcePath, destinationPath);
        }
      });
      await get().refreshVault();
    } catch (error) {
      console.error("Failed to duplicate vault path:", error);
      alertT("alerts.duplicateError", { error: String(error) });
    }
  },

  // ===== Recents =====
  addRecent: (item) => {
    const next: RecentItem = { ...item, openedAt: Date.now() };
    const filtered = get().recents.filter(
      (r) => !(r.type === item.type && r.relativePath === item.relativePath),
    );
    const merged = [next, ...filtered].slice(0, 20);
    set({ recents: merged });
    try { localStorage.setItem("tp-recents", JSON.stringify(merged)); } catch {}
  },

  clearRecents: () => {
    set({ recents: [] });
    try { localStorage.removeItem("tp-recents"); } catch {}
  },
}));
