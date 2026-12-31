import type { JSONContent } from "@tiptap/react";
import type { Edge as FlowEdge, Node as FlowNode } from "@xyflow/react";
import type { DirEntry } from "@tauri-apps/plugin-fs";
import type { StateCreator } from "zustand";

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
  content: JSONContent;
}

export interface MindmapData {
  version: 1;
  nodes: FlowNode[];
  edges: FlowEdge[];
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
  dense_score?: number;
  printed_page?: string;
  section_label?: string;
  lore_book_slug?: string;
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

export interface SaveLessonOptions {
  allowRename?: boolean;
}

export const AI_CONTEXT_SIZES: number[] = [4096, 8192, 16384, 32768, 65536, 131072];

export type SidebarOrderMap = Record<string, string[]>;

export interface UISettings {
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
  aiRagRerankEnabled: boolean;
  aiRagEmbedderId: string | null;
  loreBridgeEnabled: boolean;
  loreBridgeVaultDir: string | null;
  loreBridgeBinaryPath: string | null;
  loreBridgeHybrid: boolean;
  loreBridgeIncludeSolutions: boolean;
  trashAutoClearDays: number | null;
  language: "en" | "de";
}

export interface UiSlice {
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
  trashAutoClearDays: number | null;
  language: "en" | "de";
  debugEvents: DebugEventEntry[];
  draggedMaterial: DraggedMaterialRef | null;
  pendingMaterialDrop: PendingMaterialDropRef | null;
  sidebarOpen: boolean;
  currentView: "editor" | "calendar" | "mindmap";
  recents: RecentItem[];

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
  setTrashAutoClearDays: (days: number | null) => void;
  setLanguage: (language: "en" | "de") => void;
  logDebug: (source: string, action: string, detail?: string) => void;
  clearDebugEvents: () => void;
  setDraggedMaterial: (material: DraggedMaterialRef | null) => void;
  setPendingMaterialDrop: (drop: PendingMaterialDropRef | null) => void;
  setCurrentView: (view: "editor" | "calendar" | "mindmap") => Promise<void>;
  addRecent: (item: Omit<RecentItem, "openedAt">) => void;
  clearRecents: () => void;
}

export interface AiSlice {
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
  aiRagRerankEnabled: boolean;
  aiRagEmbedderId: string | null;
  loreBridgeEnabled: boolean;
  loreBridgeVaultDir: string | null;
  loreBridgeBinaryPath: string | null;
  loreBridgeHybrid: boolean;
  loreBridgeIncludeSolutions: boolean;
  subjectDatabases: SubjectDbInfo[];
  activeChatSource: "off" | "local" | "lore";
  activeChatDb: string | null;
  activeChatGrade: string | null;
  activeChatTopic: string | null;
  activeChatFile: string | null;
  activeLoreBook: string | null;
  activeLoreSubject: string | null;
  activeLoreKind: string | null;
  chatContextBudget: ChatContextBudget | null;
  aiStatusMessage: string | null;
  activeSelectionAiRequestId: string | null;
  aiSelectionStartedAt: number | null;

  setSubjectDatabases: (dbs: SubjectDbInfo[]) => void;
  setActiveChatSource: (source: "off" | "local" | "lore") => void;
  setActiveChatDb: (db: string | null) => void;
  setActiveChatGrade: (grade: string | null) => void;
  setActiveChatTopic: (topic: string | null) => void;
  setActiveChatFile: (file: string | null) => void;
  setActiveLoreBook: (book: string | null) => void;
  setActiveLoreSubject: (subject: string | null) => void;
  setActiveLoreKind: (kind: string | null) => void;
  setChatContextBudget: (budget: ChatContextBudget | null) => void;
  setAiStatusMessage: (message: string | null) => void;
  setActiveSelectionAiRequest: (requestId: string | null) => void;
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
  setAiRagRerankEnabled: (enabled: boolean) => void;
  setAiRagEmbedderId: (embedderId: string | null) => void;
  setLoreBridgeEnabled: (enabled: boolean) => void;
  setLoreBridgeVaultDir: (dir: string | null) => void;
  setLoreBridgeBinaryPath: (path: string | null) => void;
  setLoreBridgeHybrid: (enabled: boolean) => void;
  setLoreBridgeIncludeSolutions: (enabled: boolean) => void;
}

export interface VaultSlice {
  isInitialized: boolean;
  vaultPath: string | null;
  lessonPlans: DirEntry[];
  mindmaps: DirEntry[];
  lessonTree: MaterialEntry[];
  mindmapTree: MaterialEntry[];
  materials: MaterialEntry[];
  trashEntries: MaterialEntry[];
  lessonSearchIndex: Record<string, string>;
  mindmapSearchIndex: Record<string, string>;
  isSearchIndexing: boolean;
  lessonSubjectIndex: Record<string, string>;
  lessonClassIndex: Record<string, string>;
  lessonPeriodIndex: Record<string, string>;
  lessonRoomIndex: Record<string, string>;
  lessonTopicIndex: Record<string, string>;
  vaultItemOrder: Record<string, string[]>;

  initVault: () => Promise<void>;
  cleanupOldTrashItems: () => Promise<void>;
  openVault: () => Promise<void>;
  refreshVault: () => Promise<void>;
  createVaultFolder: (folderName: string, parentPath?: string) => Promise<void>;
  setVaultItemOrder: (folderPath: string, orderedItemKeys: string[]) => Promise<void>;
  addMaterialFiles: (targetSubFolder?: string) => Promise<string[]>;
  addMaterialDirectory: (targetSubFolder?: string) => Promise<string | null>;
  deleteMaterialEntry: (relativePath: string, isDirectory: boolean) => Promise<void>;
  renameMaterialEntry: (relativePath: string, newName: string) => Promise<void>;
  renameVaultPath: (root: VaultRoot, relativePath: string, newName: string) => Promise<void>;
  moveVaultPath: (root: VaultRoot, sourceRelative: string, targetFolderRelative: string) => Promise<void>;
  deleteVaultPath: (root: VaultRoot, relativePath: string, isDirectory: boolean) => Promise<void>;
  duplicateVaultPath: (root: VaultRoot, relativePath: string) => Promise<void>;
  restoreTrashEntry: (relativePath: string, isDirectory: boolean) => Promise<void>;
  isEmptyingTrash: boolean;
  permanentlyDeleteTrashEntry: (relativePath: string, isDirectory: boolean) => Promise<void>;
  emptyTrash: (items: Array<{ relativePath: string; isDirectory: boolean }>) => Promise<void>;
}

export interface CalendarSlice {
  lessonPlannedDateIndex: Record<string, string | null>;
  lessonCalendarOrderIndex: Record<string, number>;

  rescheduleLesson: (
    fileName: string,
    plannedDate: Date,
    options?: { skipRefresh?: boolean },
  ) => Promise<string | null>;
  reorderCalendarLessons: (orderedRelativePaths: string[]) => Promise<void>;
}

export interface EditorSlice {
  activeFilePath: string | null;
  activeFileContent: LessonData | null;
  activeMindmapContent: MindmapData | null;
  /** Timestamp (ms) of the last successful lesson/mindmap save, for the status bar. */
  lastSavedAt: number | null;
  /** Dirty/saving state of the document currently in the editor/mindmap. */
  documentSaveState: "idle" | "dirty" | "saving" | "saved" | "error";
  setDocumentSaveState: (state: EditorSlice["documentSaveState"]) => void;

  /**
   * Bridge that lets the TopBar call Editor-internal actions (save/preview/print/export)
   * and toggle its side panels. Editor registers these on mount; TopBar consumes them.
   */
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
  setEditorActions: (actions: EditorSlice["editorActions"]) => void;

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
  setMindmapActions: (actions: EditorSlice["mindmapActions"]) => void;

  createNewLesson: (plannedDate?: Date, subFolder?: string) => Promise<void>;
  duplicateLesson: (fileName: string) => Promise<void>;
  deleteLesson: (fileName: string) => Promise<void>;
  /**
   * Move several lessons to Trash with one flush and one final vault refresh.
   * Returns which items were deleted and which failed so callers can keep the
   * failed items selected/actionable.
   */
  deleteLessons: (
    fileNames: string[],
  ) => Promise<Array<{ fileName: string; deleted: boolean }>>;
  renameLesson: (oldFileName: string, newName: string) => Promise<void>;
  saveActiveLesson: (
    content: JSONContent,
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
  saveActiveMindmap: (nodes: FlowNode[], edges: FlowEdge[]) => Promise<boolean>;
  /**
   * Write a complete mindmap payload to an explicit path without touching the
   * active-document state. Used by the MindmapView switch/unmount/close
   * flush: those run after the store may already point at a different file,
   * so the flush must target the outgoing path explicitly.
   */
  saveMindmapAtPath: (
    filePath: string,
    nodes: FlowNode[],
    edges: FlowEdge[],
    options?: { silent?: boolean },
  ) => Promise<boolean>;
  openMindmap: (fileName: string) => Promise<void>;
}

export type AppState = UiSlice & AiSlice & VaultSlice & EditorSlice & CalendarSlice;
export type AppSlice<T> = StateCreator<AppState, [], [], T>;
