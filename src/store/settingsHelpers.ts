import { join } from "@tauri-apps/api/path";
import { ask, message } from "@tauri-apps/plugin-dialog";
import { exists, mkdir, readTextFile } from "@tauri-apps/plugin-fs";
import { load } from "@tauri-apps/plugin-store";
import { t } from "../i18n/translations";
import { flushOpenDocuments } from "../utils/closeFlush";
import {
  AI_CONTEXT_SIZES,
  type AppState,
  type SidebarSectionKey,
  type UISettings,
} from "./types";
import { SETTINGS_BACKUP_DIR, writeTextFileAtomic } from "./vaultFsHelpers";

export const STORE_KEY = "teacherpro-settings.json";
export const SETTINGS_BACKUP_FILE = "ui-settings.backup.json";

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
  aiRagRerankEnabled: false,
  aiRagEmbedderId: "granite-embedding-311m-multilingual-r2-q8",
  loreBridgeEnabled: false,
  loreBridgeVaultDir: null,
  loreBridgeBinaryPath: null,
  loreBridgeHybrid: false,
  loreBridgeIncludeSolutions: true,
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
    aiRagRerankEnabled:
      typeof source.aiRagRerankEnabled === "boolean"
        ? source.aiRagRerankEnabled
        : DEFAULT_UI_SETTINGS.aiRagRerankEnabled,
    aiRagEmbedderId:
      source.aiRagEmbedderId === null
        ? null
        : typeof source.aiRagEmbedderId === "string" && source.aiRagEmbedderId.trim()
          ? source.aiRagEmbedderId.trim()
          : DEFAULT_UI_SETTINGS.aiRagEmbedderId,
    loreBridgeEnabled:
      typeof source.loreBridgeEnabled === "boolean"
        ? source.loreBridgeEnabled
        : DEFAULT_UI_SETTINGS.loreBridgeEnabled,
    loreBridgeVaultDir:
      typeof source.loreBridgeVaultDir === "string" && source.loreBridgeVaultDir.trim()
        ? source.loreBridgeVaultDir.trim()
        : null,
    loreBridgeBinaryPath:
      typeof source.loreBridgeBinaryPath === "string" && source.loreBridgeBinaryPath.trim()
        ? source.loreBridgeBinaryPath.trim()
        : null,
    loreBridgeHybrid:
      typeof source.loreBridgeHybrid === "boolean"
        ? source.loreBridgeHybrid
        : DEFAULT_UI_SETTINGS.loreBridgeHybrid,
    loreBridgeIncludeSolutions:
      typeof source.loreBridgeIncludeSolutions === "boolean"
        ? source.loreBridgeIncludeSolutions
        : DEFAULT_UI_SETTINGS.loreBridgeIncludeSolutions,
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
    aiRagRerankEnabled: settings.aiRagRerankEnabled,
    aiRagEmbedderId: settings.aiRagEmbedderId,
    loreBridgeEnabled: settings.loreBridgeEnabled,
    loreBridgeVaultDir: settings.loreBridgeVaultDir,
    loreBridgeBinaryPath: settings.loreBridgeBinaryPath,
    loreBridgeHybrid: settings.loreBridgeHybrid,
    loreBridgeIncludeSolutions: settings.loreBridgeIncludeSolutions,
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

let uiSettingsPersistChain: Promise<void> = Promise.resolve();

export function awaitUiSettingsPersistChain(): Promise<void> {
  return uiSettingsPersistChain;
}

export function persistUiSettings(patch: Partial<UISettings>): Promise<void> {
  if (!getIsInitializedFn()) {
    return Promise.resolve();
  }

  const run = uiSettingsPersistChain.then(() => writeUiSettings(patch));
  const caught = run.catch((error) => {
    console.warn("Could not persist UI settings", error);
  });
  uiSettingsPersistChain = caught;
  return caught;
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

export function tr(key: string, params?: Record<string, string | number>): string {
  return t(getLanguageFn(), key, params);
}

export function alertT(
  key: string,
  params?: Record<string, string | number>,
  kind: "info" | "warning" | "error" = "warning",
): void {
  void message(tr(key, params), { title: "TeacherPro", kind }).catch((error) => {
    console.error("Failed to show alert dialog:", error);
  });
}

/**
 * Flush the currently open document before switching, renaming or deleting
 * the file it lives in.
 */
export async function flushBeforeDocumentChange(): Promise<boolean> {
  const result = await flushOpenDocuments();
  if (result.ok) {
    return true;
  }
  try {
    return await ask(tr("alerts.saveBeforeSwitch"), {
      title: tr("statusBar.saveFailed"),
      kind: "warning",
      okLabel: tr("common.yes"),
      cancelLabel: tr("common.no"),
    });
  } catch (error) {
    console.error("Failed to show save-before-switch dialog:", error);
    return false;
  }
}
