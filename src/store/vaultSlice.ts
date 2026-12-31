import { ask, open } from "@tauri-apps/plugin-dialog";
import {
  readDir,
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
import {
  findTrashManifestEntry,
  isSafeTrashPathSegment,
  isTrashEntryExpired,
  isValidStoredRelativeVaultPath,
  isValidTrashRelativePath,
  removeTrashManifestEntry,
  stripTrashEntryName,
  TRASH_SECTIONS,
  type TrashSection,
} from "../utils/trash";
import { enqueueDocumentWrite } from "../utils/documentWriteQueue";
import { isValidVaultEntryName } from "../utils/lessonFileName";
import {
  collectLessonMaterialReferences,
  collectMindmapMaterialReferences,
  materialReferenceMatchesRename,
} from "../utils/materialReferences";
import {
  abortSearchIndexBuild,
  alertT,
  appendRelativePath,
  applyUiSettingsToState,
  awaitUiSettingsPersistChain,
  beginSearchIndexBuild,
  buildLessonIndices,
  buildMindmapSearchIndex,
  bumpSearchIndexBuildVersion,
  byName,
  copyDirectoryRecursive,
  duplicateLessonText,
  ensureUniqueTargetPath,
  extractBaseName,
  finalizeSearchIndexBuild,
  flushBeforeDocumentChange,
  grantVaultScope,
  lessonIdentityRegistry,
  movePathToTrash,
  normalizeUiSettings,
  persistRecents,
  pruneEmptyTrashSections,
  readMaterialTree,
  readSidebarOrder,
  readTrashManifest,
  readUiSettingsBackup,
  removeRecentPaths,
  relativePathWithin,
  remapRecentPaths,
  STORE_KEY,
  tr,
  updateTrashManifest,
  writeSidebarOrder,
  writeTextFileAtomic,
  writeUiSettingsBackup,
} from "./helpers";
import type { AppSlice, MaterialEntry, UISettings, VaultSlice } from "./types";

let lastTrashCleanupKey: string | null = null;

interface MaterialReferenceImpact {
  links: number;
  documents: number;
}

async function countAffectedMaterialReferences(params: {
  vaultPath: string;
  oldRelativePath: string;
  root: "Lesson Plans" | "Mindmaps";
  entries: MaterialEntry[];
  collectReferences: (data: unknown) => string[];
}): Promise<MaterialReferenceImpact> {
  const { vaultPath, oldRelativePath, root, entries, collectReferences } = params;
  let links = 0;
  let documents = 0;

  const visit = async (nodes: MaterialEntry[]) => {
    for (const entry of nodes) {
      if (entry.isDirectory) {
        await visit(entry.children);
        continue;
      }
      if (!entry.name.toLowerCase().endsWith(".json")) {
        continue;
      }
      const filePath = await join(
        vaultPath,
        root,
        ...entry.relativePath.split("/").filter(Boolean),
      );
      try {
        const parsed = JSON.parse(await readTextFile(filePath));
        const affected = collectReferences(parsed).filter((reference) =>
          materialReferenceMatchesRename(reference, oldRelativePath),
        ).length;
        if (affected > 0) {
          links += affected;
          documents += 1;
        }
      } catch (error) {
        console.warn(`Could not scan material references in ${filePath}`, error);
      }
    }
  };

  await visit(entries);
  return { links, documents };
}

/**
 * Warn before a material path change would orphan material links in existing
 * lesson or mindmap JSON. The JSON files are deliberately not rewritten.
 */
async function confirmMaterialPathChange(
  vaultPath: string,
  oldRelativePath: string,
  lessonTree: MaterialEntry[] | undefined,
  mindmapTree: MaterialEntry[] | undefined,
): Promise<boolean> {
  const oldPath = oldRelativePath.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!oldPath) {
    return true;
  }
  const [lessons, mindmaps] = await Promise.all([
    countAffectedMaterialReferences({
      vaultPath,
      oldRelativePath: oldPath,
      root: "Lesson Plans",
      entries: lessonTree ?? [],
      collectReferences: collectLessonMaterialReferences,
    }),
    countAffectedMaterialReferences({
      vaultPath,
      oldRelativePath: oldPath,
      root: "Mindmaps",
      entries: mindmapTree ?? [],
      collectReferences: collectMindmapMaterialReferences,
    }),
  ]);
  const links = lessons.links + mindmaps.links;
  if (links === 0) {
    return true;
  }
  return ask(
    tr("alerts.materialRenameBreaksReferences", {
      name: oldPath,
      links,
      lessons: lessons.documents,
      mindmaps: mindmaps.documents,
    }),
    {
      title: tr("alerts.materialRenameWarningTitle"),
      kind: "warning",
      okLabel: tr("common.rename"),
      cancelLabel: tr("common.cancel"),
    },
  );
}

export const createVaultSlice: AppSlice<VaultSlice> = (set, get) => ({
  isInitialized: false,
  vaultPath: null,
  lessonPlans: [],
  mindmaps: [],
  lessonTree: [],
  mindmapTree: [],
  materials: [],
  trashEntries: [],
  lessonSearchIndex: {},
  mindmapSearchIndex: {},
  isSearchIndexing: false,
  lessonSubjectIndex: {},
  lessonClassIndex: {},
  lessonPeriodIndex: {},
  lessonRoomIndex: {},
  lessonTopicIndex: {},
  vaultItemOrder: {},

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
        await awaitUiSettingsPersistChain();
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
        bumpSearchIndexBuildVersion();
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
              aiRagRerankEnabled: _aiRagRerankEnabled,
              aiRagEmbedderId: _aiRagEmbedderId,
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
        } catch (e) {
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

    // Clean up old trash items at most once per vault/day instead of on every
    // create/rename/import refresh.
    if (trashAutoClearDays !== null) {
      const cleanupKey = `${vaultPath}|${trashAutoClearDays}|${new Date().toDateString()}`;
      if (lastTrashCleanupKey !== cleanupKey) {
        await cleanupOldTrashItems();
        lastTrashCleanupKey = cleanupKey;
      }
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

      const buildVersion = beginSearchIndexBuild();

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
          const [nextLessonIndices, nextMindmapIndex] = await Promise.all([
            buildLessonIndices(vaultPath, lessonTree),
            buildMindmapSearchIndex(vaultPath, mindmapTree),
          ]);

          const finalized = finalizeSearchIndexBuild(
            buildVersion,
            nextLessonIndices,
            nextMindmapIndex,
          );
          if (!finalized) {
            return;
          }

          set({
            lessonSearchIndex: finalized.lessonIndices.searchIndex,
            mindmapSearchIndex: finalized.mindmapIndex,
            lessonSubjectIndex: finalized.lessonIndices.subjects,
            lessonClassIndex: finalized.lessonIndices.classNames,
            lessonPeriodIndex: finalized.lessonIndices.periods,
            lessonRoomIndex: finalized.lessonIndices.rooms,
            lessonTopicIndex: finalized.lessonIndices.topics,
            lessonPlannedDateIndex: finalized.lessonIndices.plannedDates,
            lessonCalendarOrderIndex: finalized.lessonIndices.calendarOrders,
            isSearchIndexing: false,
          });
        } catch (indexError) {
          console.warn("Failed to build search index", indexError);
          if (abortSearchIndexBuild(buildVersion)) {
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
    if (!(await flushBeforeDocumentChange())) return;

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

      const confirmed = await confirmMaterialPathChange(
        vaultPath,
        sourceSegments.join("/"),
        get().lessonTree,
        get().mindmapTree,
      );
      if (!confirmed) return;

      await enqueueDocumentWrite(() => rename(sourcePath, targetPath));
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
      if (
        pathSegments.length < 2 ||
        pathSegments.some((segment) => !isSafeTrashPathSegment(segment))
      ) {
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
      const topLevelSegments = pathSegments;
      const topLevelTrashName =
        topLevelSegments.length > 2 ? topLevelSegments[1] : trashName;
      const manifestEntry = findTrashManifestEntry(
        manifest,
        section,
        topLevelTrashName,
      );

      let restoredName = stripTrashEntryName(trashName, section);
      let destinationRoot = await join(vaultPath, section);

      const originalRelativePath = manifestEntry?.originalRelativePath.trim();
      if (originalRelativePath && isValidStoredRelativeVaultPath(originalRelativePath)) {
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

  isEmptyingTrash: false,
  permanentlyDeleteTrashEntry: async (relativePath: string, isDirectory: boolean) => {
    const { vaultPath } = get();
    if (!vaultPath) return;

    try {
      if (!isValidTrashRelativePath(relativePath)) {
        alertT("alerts.deleteTrashInvalid");
        return;
      }
      const pathSegments = relativePath.split("/").filter(Boolean);
      const trashTargetPath = await join(vaultPath, "Trash", ...pathSegments);
      await remove(trashTargetPath, isDirectory ? { recursive: true } : undefined);

      const sectionName = pathSegments[0];
      if (
        pathSegments.length >= 2 &&
        (TRASH_SECTIONS as readonly string[]).includes(sectionName)
      ) {
        const section = sectionName as TrashSection;
        // Nested children share their top-level trashed folder/file manifest entry.
        const trashName =
          pathSegments.length > 2 ? pathSegments[1] : pathSegments[pathSegments.length - 1];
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

  emptyTrash: async (items) => {
    const { vaultPath, isEmptyingTrash } = get();
    if (!vaultPath || isEmptyingTrash || items.length === 0) return;

    set({ isEmptyingTrash: true });
    const manifestRemovals: Array<{ section: TrashSection; name: string }> = [];
    const errors: string[] = [];

    try {
      for (const item of items) {
        if (!isValidTrashRelativePath(item.relativePath)) {
          errors.push(item.relativePath);
          continue;
        }
        try {
          const pathSegments = item.relativePath.split("/").filter(Boolean);
          const trashTargetPath = await join(vaultPath, "Trash", ...pathSegments);
          await remove(trashTargetPath, item.isDirectory ? { recursive: true } : undefined);

          const sectionName = pathSegments[0];
          if (
            pathSegments.length >= 2 &&
            (TRASH_SECTIONS as readonly string[]).includes(sectionName)
          ) {
            const trashName =
              pathSegments.length > 2 ? pathSegments[1] : pathSegments[pathSegments.length - 1];
            manifestRemovals.push({ section: sectionName as TrashSection, name: trashName });
          }
        } catch (error) {
          console.error("Failed to permanently delete trash entry:", item.relativePath, error);
          errors.push(`${item.relativePath}: ${String(error)}`);
        }
      }

      if (manifestRemovals.length > 0) {
        try {
          await updateTrashManifest(vaultPath, (manifest) => {
            let next = manifest;
            for (const entry of manifestRemovals) {
              next = removeTrashManifestEntry(next, entry.section, entry.name);
            }
            return next;
          });
        } catch (error) {
          console.warn("Could not update trash manifest after emptying trash", error);
        }
      }

      await get().refreshVault();
      if (errors.length > 0) {
        alertT("alerts.deleteTrashError", { error: errors.join("; ") });
      }
    } finally {
      set({ isEmptyingTrash: false });
    }
  },

  // ===== Generic vault path operations =====
  renameVaultPath: async (root, relativePath, newName) => {
    const { vaultPath } = get();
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

      if (root === "Materials") {
        const confirmed = await confirmMaterialPathChange(
          vaultPath,
          relativePath,
          get().lessonTree,
          get().mindmapTree,
        );
        if (!confirmed) return;
      }

      await enqueueDocumentWrite(() => rename(oldPath, newPath));
      // Re-read the active path after awaiting: flushing a placeholder lesson
      // above may have auto-renamed it before the queued rename ran.
      const currentActivePath = get().activeFilePath;
      const activeRelative = currentActivePath
        ? relativePathWithin(currentActivePath, oldPath)
        : null;
      if (activeRelative !== null) {
        set({ activeFilePath: appendRelativePath(newPath, activeRelative) });
      }
      if (root === "Lesson Plans") lessonIdentityRegistry.rebind(oldPath, newPath);

      // Materials are not stored in recents; only lessons and mindmaps share
      // relative-path namespaces with recent entries.
      if (root !== "Materials") {
        const newRelativePath = [...parentSegs, finalName].join("/");
        const nextRecents = remapRecentPaths(
          get().recents,
          root === "Lesson Plans" ? "lesson" : "mindmap",
          relativePath,
          newRelativePath,
        );
        set({ recents: nextRecents });
        persistRecents(nextRecents);
      }

      await get().refreshVault();
    } catch (error) {
      console.error("Failed to rename vault path:", error);
      alertT("alerts.renameError", { error: String(error) });
    }
  },

  moveVaultPath: async (root, sourceRelative, targetFolderRelative) => {
    const { vaultPath } = get();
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
      if (!(await exists(sourcePath))) return;

      if (!(await exists(targetFolderPath))) {
        await mkdir(targetFolderPath, { recursive: true });
      }
      const newPath = await ensureUniqueTargetPath(targetFolderPath, itemName);

      if (root === "Materials") {
        const confirmed = await confirmMaterialPathChange(
          vaultPath,
          sourceRelative,
          get().lessonTree,
          get().mindmapTree,
        );
        if (!confirmed) return;
      }

      await enqueueDocumentWrite(() => rename(sourcePath, newPath));
      if (root === "Lesson Plans") lessonIdentityRegistry.rebind(sourcePath, newPath);
      const currentActivePath = get().activeFilePath;
      const activeRelative = currentActivePath
        ? relativePathWithin(currentActivePath, sourcePath)
        : null;
      if (activeRelative !== null) {
        set({ activeFilePath: appendRelativePath(newPath, activeRelative) });
      }

      if (root !== "Materials") {
        const finalItemName = extractBaseName(newPath);
        const newRelativePath = [...targetSegs, finalItemName].join("/");
        const nextRecents = remapRecentPaths(
          get().recents,
          root === "Lesson Plans" ? "lesson" : "mindmap",
          sourceRelative,
          newRelativePath,
        );
        set({ recents: nextRecents });
        persistRecents(nextRecents);
      }

      await get().refreshVault();
    } catch (error) {
      console.error("Failed to move vault path:", error);
      alertT("alerts.moveError", { error: String(error) });
    }
  },

  deleteVaultPath: async (root, relativePath, isDirectory) => {
    const { vaultPath } = get();
    if (!vaultPath) return;
    if (!(await flushBeforeDocumentChange())) return;
    try {
      const segs = relativePath.split("/").filter(Boolean);
      if (segs.length === 0) return;
      const sourcePath = await join(vaultPath, root, ...segs);
      const originalName = segs[segs.length - 1];
      const trashSection = root === "Materials" ? "Materials" : root;
      // Materials entries carry the same file-/folder- prefix as
      // deleteMaterialEntry, so manifest-less restores strip it consistently.
      const trashEntryName =
        trashSection === "Materials"
          ? `${isDirectory ? "folder" : "file"}-${originalName}`
          : originalName;
      const moved = await enqueueDocumentWrite(() =>
        movePathToTrash(
          vaultPath,
          sourcePath,
          trashSection,
          trashEntryName,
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
      const currentActivePath = get().activeFilePath;
      if (currentActivePath && relativePathWithin(currentActivePath, sourcePath) !== null) {
        set({ activeFilePath: null, activeFileContent: null, activeMindmapContent: null });
      }
      if (root === "Lesson Plans" || root === "Mindmaps") {
        const recentType = root === "Lesson Plans" ? "lesson" : "mindmap";
        const nextRecents = removeRecentPaths(get().recents, recentType, relativePath);
        if (nextRecents.length !== get().recents.length) {
          set({ recents: nextRecents });
          persistRecents(nextRecents);
        }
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
});
