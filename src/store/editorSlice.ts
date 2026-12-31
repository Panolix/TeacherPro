import type { JSONContent } from "@tiptap/react";
import type { Edge as FlowEdge, Node as FlowNode } from "@xyflow/react";
import {
  readTextFile,
  rename,
  mkdir,
  exists,
} from "@tauri-apps/plugin-fs";
import { join } from "@tauri-apps/api/path";
import { enqueueDocumentWrite } from "../utils/documentWriteQueue";
import { parseIsoToLocalDate } from "../utils/dates";
import {
  isPlaceholderLessonFileName,
  isValidVaultEntryName,
  sanitizeLessonFileStem,
} from "../utils/lessonFileName";
import {
  alertT,
  backupDocumentBeforeWrite,
  buildLessonSearchIndexPatch,
  buildMindmapSearchText,
  createPlannedForIso,
  duplicateLessonText,
  ensureUniqueTargetPath,
  extractBaseName,
  flushBeforeDocumentChange,
  lessonIdentityRegistry,
  movePathToTrash,
  normalizeLessonMetadata,
  persistRecents,
  relativePathForRoot,
  relativePathWithin,
  remapRecentPaths,
  recordPendingLessonSearchIndexUpdate,
  recordPendingMindmapSearchIndexUpdate,
  removeRecentPaths,
  sameVaultPath,
  stripLegacyLessonHeading,
  tr,
  writeTextFileAtomic,
} from "./helpers";
import type {
  AppSlice,
  EditorSlice,
  LessonData,
  LessonMetadata,
  MindmapData,
  SaveLessonOptions,
} from "./types";

// Monotonic token for async openLesson/openMindmap calls: whichever read
// finishes last must not overwrite a newer open request.
let openRequestSequence = 0;

export const createEditorSlice: AppSlice<EditorSlice> = (set, get) => ({
  activeFilePath: null,
  activeFileContent: null,
  activeMindmapContent: null,
  lastSavedAt: null,
  documentSaveState: "idle",
  setDocumentSaveState: (state) => {
    if (get().documentSaveState !== state) {
      set({ documentSaveState: state });
    }
  },
  editorActions: null,
  setEditorActions: (actions) => set({ editorActions: actions }),
  mindmapActions: null,
  setMindmapActions: (actions) => set({ mindmapActions: actions }),

  createNewLesson: async (plannedDate?: Date, subFolder?: string) => {
    const { vaultPath } = get();
    if (!vaultPath) return;
    openRequestSequence += 1;
    if (!(await flushBeforeDocumentChange())) return;

    try {
      const { language } = get();
      const now = new Date();
      const rawDate = plannedDate || now;
      const dateToUse = new Date(
        rawDate.getFullYear(),
        rawDate.getMonth(),
        rawDate.getDate(),
      );
      // Weekly view only shows Monday-Friday; clamp weekend dates to Friday
      // so a lesson created from the mini calendar is visible in the grid.
      if (dateToUse.getDay() === 6) {
        dateToUse.setDate(dateToUse.getDate() - 1);
      } else if (dateToUse.getDay() === 0) {
        dateToUse.setDate(dateToUse.getDate() - 2);
      }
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
          plannedFor: createPlannedForIso(dateToUse),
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
        },
      };

      await writeTextFileAtomic(filePath, JSON.stringify(initialContent, null, 2));
      const registeredLesson = lessonIdentityRegistry.identify(filePath, initialContent);
      set({
        activeFilePath: filePath,
        activeFileContent: registeredLesson,
        activeMindmapContent: null,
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
      const sourceSegments = fileName.split("/").filter(Boolean);
      const sourceName = sourceSegments[sourceSegments.length - 1] ?? fileName;
      const parentSegments = sourceSegments.slice(0, -1);
      const sourcePath = await join(lessonPlansFolder, ...sourceSegments);
      const destinationFolder =
        parentSegments.length > 0
          ? await join(lessonPlansFolder, ...parentSegments)
          : lessonPlansFolder;

      const stem = sourceName.replace(/\.json$/i, "");
      const duplicateBaseName = `${stem} (Copy).json`;
      const destinationPath = await ensureUniqueTargetPath(destinationFolder, duplicateBaseName);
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

  deleteLesson: async (fileName: string) => {
    const { vaultPath } = get();
    if (!vaultPath) return;
    if (!(await flushBeforeDocumentChange())) return;

    try {
      const lessonPlansFolder = await join(vaultPath, "Lesson Plans");
      const filePath = await join(lessonPlansFolder, ...fileName.split("/").filter(Boolean));
      // Extract just the basename for trash naming (handles nested paths like "Folder/Lesson.json")
      const baseName = fileName.split("/").pop() || fileName;
      const didMove = await enqueueDocumentWrite(() =>
        movePathToTrash(vaultPath, filePath, "Lesson Plans", baseName),
      );

      if (!didMove) {
        console.warn(`Skipped deleting lesson \"${fileName}\" because it no longer exists.`);
      }

      const currentActivePath = get().activeFilePath;
      if (currentActivePath && relativePathWithin(currentActivePath, filePath) !== null) {
        set({ activeFilePath: null, activeFileContent: null, activeMindmapContent: null });
      }
      lessonIdentityRegistry.rebind(filePath, null);

      const nextRecents = removeRecentPaths(get().recents, "lesson", fileName);
      if (nextRecents.length !== get().recents.length) {
        set({ recents: nextRecents });
        persistRecents(nextRecents);
      }

      await get().refreshVault();
    } catch (error) {
      console.error("Failed to delete lesson:", error);
      alertT("alerts.deleteLesson", { error: String(error) });
    }
  },

  deleteLessons: async (fileNames) => {
    const { vaultPath } = get();
    if (!vaultPath) {
      return fileNames.map((fileName) => ({ fileName, deleted: false }));
    }
    if (fileNames.length === 0) {
      return [];
    }
    if (!(await flushBeforeDocumentChange())) {
      return fileNames.map((fileName) => ({ fileName, deleted: false }));
    }

    const results: Array<{ fileName: string; deleted: boolean }> = [];
    try {
      const lessonPlansFolder = await join(vaultPath, "Lesson Plans");
      for (const fileName of fileNames) {
        try {
          const filePath = await join(
            lessonPlansFolder,
            ...fileName.split("/").filter(Boolean),
          );
          const baseName = fileName.split("/").pop() || fileName;
          const didMove = await enqueueDocumentWrite(() =>
            movePathToTrash(vaultPath, filePath, "Lesson Plans", baseName),
          );
          if (!didMove) {
            console.warn(
              `Skipped deleting lesson "${fileName}" because it no longer exists.`,
            );
            results.push({ fileName, deleted: false });
            continue;
          }

          const currentActivePath = get().activeFilePath;
          if (
            currentActivePath &&
            relativePathWithin(currentActivePath, filePath) !== null
          ) {
            set({
              activeFilePath: null,
              activeFileContent: null,
              activeMindmapContent: null,
            });
          }
          lessonIdentityRegistry.rebind(filePath, null);

          const nextRecents = removeRecentPaths(
            get().recents,
            "lesson",
            fileName,
          );
          if (nextRecents.length !== get().recents.length) {
            set({ recents: nextRecents });
            persistRecents(nextRecents);
          }
          results.push({ fileName, deleted: true });
        } catch (error) {
          console.error(`Failed to delete lesson "${fileName}":`, error);
          results.push({ fileName, deleted: false });
        }
      }
    } catch (error) {
      console.error("Failed to delete lessons:", error);
      const recorded = new Set(results.map((result) => result.fileName));
      for (const fileName of fileNames) {
        if (!recorded.has(fileName)) {
          results.push({ fileName, deleted: false });
        }
      }
    } finally {
      try {
        await get().refreshVault();
      } catch (refreshError) {
        console.error("Failed to refresh vault after deleting lessons:", refreshError);
      }
    }
    return results;
  },

  renameLesson: async (oldFileName: string, newName: string) => {
    const { vaultPath } = get();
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

      const caseOnlyRename =
        oldPath.replace(/\\/g, "/").toLowerCase() ===
        newPath.replace(/\\/g, "/").toLowerCase();
      if (!caseOnlyRename && (await exists(newPath))) {
        alertT("alerts.lessonNameExists");
        return;
      }

      await enqueueDocumentWrite(async () => {
        if (caseOnlyRename) {
          // Case-insensitive filesystems report the target as existing for a
          // case-only rename; move via a temporary sibling to change case.
          const tempPath = `${oldPath}.rename-${Date.now()}.tmp`;
          await rename(oldPath, tempPath);
          await rename(tempPath, newPath);
        } else {
          await rename(oldPath, newPath);
        }
      });
      lessonIdentityRegistry.rebind(oldPath, newPath);

      const nextRecents = remapRecentPaths(get().recents, "lesson", oldFileName, nextFileName);
      set({ recents: nextRecents });
      persistRecents(nextRecents);

      const currentActivePath = get().activeFilePath;
      if (currentActivePath && sameVaultPath(currentActivePath, oldPath)) {
        set({ activeFilePath: newPath });
      }

      await get().refreshVault();
    } catch (error) {
      console.error("Failed to rename lesson:", error);
      alertT("alerts.renameLesson", { error: String(error) });
    }
  },

  saveActiveLesson: async (
    content: JSONContent,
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
        const sameLiveDocument =
          !!capturedDocumentId &&
          !!liveState.activeFilePath &&
          liveState.activeFileContent?.id === capturedDocumentId;
        const baseFilePath = sameLiveDocument
          ? liveState.activeFilePath!
          : activeFilePath;
        // Use the newest queued document state for the same lesson, not the
        // stale snapshot captured when this save was scheduled: an earlier
        // queued save may have just updated metadata/notes on disk and in store.
        const baseContent =
          sameLiveDocument && liveState.activeFileContent
            ? liveState.activeFileContent
            : activeFileContent;

        const nextNotes =
          typeof updatedNotes === "string"
            ? updatedNotes
            : typeof baseContent.notes === "string"
              ? baseContent.notes
              : "";

        const newLessonData: LessonData = {
          ...baseContent,
          metadata: {
            ...baseContent.metadata,
            ...updatedMetadata,
          },
          notes: nextNotes,
          content: content,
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
        if (!normalizedActive.startsWith(normalizedPrefix)) {
          // Defensive guard: never write lesson JSON over a non-lesson path
          // (e.g. a stale activeFilePath pointing at a mindmap).
          return true;
        }
        const relativeActive = normalizedActive.slice(normalizedPrefix.length);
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
          const plannedDate =
            parseIsoToLocalDate(newLessonData.metadata.plannedFor) ??
            parseIsoToLocalDate(newLessonData.metadata.createdAt) ??
            new Date();
          const dateStr = `${plannedDate.getFullYear()}-${String(plannedDate.getMonth() + 1).padStart(2, "0")}-${String(plannedDate.getDate()).padStart(2, "0")}`;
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
          const renamedSegments = renamedFileName.split("/").filter(Boolean);
          const renamedDir =
            renamedSegments.length > 1
              ? await join(lessonPlansFolder, ...renamedSegments.slice(0, -1))
              : lessonPlansFolder;
          const renamedBase = renamedSegments[renamedSegments.length - 1] ?? "";
          const requestedPath = await join(renamedDir, renamedBase);
          if (!sameVaultPath(requestedPath, savePath)) {
            const targetPath = (await exists(requestedPath))
              ? await ensureUniqueTargetPath(renamedDir, renamedBase)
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
          const indexPatch = relativeKey
            ? buildLessonSearchIndexPatch(newLessonData)
            : null;
          if (indexPatch) {
            recordPendingLessonSearchIndexUpdate(relativeKey, indexPatch);
          }
          set((state) => ({
            lessonSearchIndex: indexPatch
              ? { ...state.lessonSearchIndex, [relativeKey]: indexPatch.searchText }
              : state.lessonSearchIndex,
            lessonSubjectIndex: indexPatch
              ? { ...state.lessonSubjectIndex, [relativeKey]: indexPatch.subject }
              : state.lessonSubjectIndex,
            lessonClassIndex: indexPatch
              ? { ...state.lessonClassIndex, [relativeKey]: indexPatch.className }
              : state.lessonClassIndex,
            lessonPeriodIndex: indexPatch
              ? { ...state.lessonPeriodIndex, [relativeKey]: indexPatch.period }
              : state.lessonPeriodIndex,
            lessonRoomIndex: indexPatch
              ? { ...state.lessonRoomIndex, [relativeKey]: indexPatch.room }
              : state.lessonRoomIndex,
            lessonTopicIndex: indexPatch
              ? { ...state.lessonTopicIndex, [relativeKey]: indexPatch.topic }
              : state.lessonTopicIndex,
            lessonPlannedDateIndex: indexPatch
              ? {
                  ...state.lessonPlannedDateIndex,
                  [relativeKey]: indexPatch.plannedFor,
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
        // never resurrect a file the user got rid of. If an auto-rename
        // redirected the still-active document, target its new path instead.
        let targetPath = filePath;
        if (!(await exists(targetPath))) {
          const live = get();
          const liveId = live.activeFileContent?.id;
          const livePath = live.activeFilePath;
          if (
            lessonData.id &&
            liveId === lessonData.id &&
            livePath &&
            !sameVaultPath(livePath, targetPath) &&
            (await exists(livePath))
          ) {
            targetPath = livePath;
          } else {
            return false;
          }
        }

        await backupDocumentBeforeWrite(vaultPath, targetPath);
        await writeTextFileAtomic(targetPath, JSON.stringify(lessonData, null, 2));

        // Patch the search indexes when the flushed path lives in Lesson Plans.
        const lessonPlansFolder = await join(vaultPath, "Lesson Plans");
        const normalizedPrefix =
          lessonPlansFolder.replace(/\\/g, "/").replace(/\/+$/, "") + "/";
        const normalizedPath = targetPath.replace(/\\/g, "/");
        if (normalizedPath.startsWith(normalizedPrefix)) {
          const relativeKey = normalizedPath.slice(normalizedPrefix.length);
          const indexPatch = relativeKey
            ? buildLessonSearchIndexPatch(lessonData)
            : null;
          if (indexPatch) {
            recordPendingLessonSearchIndexUpdate(relativeKey, indexPatch);
          }
          set((state) => ({
            lessonSearchIndex: indexPatch
              ? { ...state.lessonSearchIndex, [relativeKey]: indexPatch.searchText }
              : state.lessonSearchIndex,
            lessonSubjectIndex: indexPatch
              ? { ...state.lessonSubjectIndex, [relativeKey]: indexPatch.subject }
              : state.lessonSubjectIndex,
            lessonClassIndex: indexPatch
              ? { ...state.lessonClassIndex, [relativeKey]: indexPatch.className }
              : state.lessonClassIndex,
            lessonPeriodIndex: indexPatch
              ? { ...state.lessonPeriodIndex, [relativeKey]: indexPatch.period }
              : state.lessonPeriodIndex,
            lessonRoomIndex: indexPatch
              ? { ...state.lessonRoomIndex, [relativeKey]: indexPatch.room }
              : state.lessonRoomIndex,
            lessonTopicIndex: indexPatch
              ? { ...state.lessonTopicIndex, [relativeKey]: indexPatch.topic }
              : state.lessonTopicIndex,
            lessonPlannedDateIndex: indexPatch
              ? {
                  ...state.lessonPlannedDateIndex,
                  [relativeKey]: indexPatch.plannedFor,
                }
              : state.lessonPlannedDateIndex,
          }));
        }

        // Echo the saved snapshot back to the store. The unmount/switch flush
        // writes through this path, so without this the editor can remount from
        // an older activeFileContent and overwrite the freshly saved text.
        const currentActivePath = get().activeFilePath;
        if (currentActivePath && sameVaultPath(currentActivePath, targetPath)) {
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
    const requestId = ++openRequestSequence;
    if (!(await flushBeforeDocumentChange())) return;
    if (requestId !== openRequestSequence) return;

    try {
      const parts = fileName.split("/").filter(Boolean);
      const filePath = await join(vaultPath, "Lesson Plans", ...parts);
      const text = await readTextFile(filePath);
      if (requestId !== openRequestSequence) return;

      if (fileName.toLowerCase().endsWith(".json")) {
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
            content: rawContent,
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
        if (requestId !== openRequestSequence) return;
        get().addRecent({ type: "lesson", relativePath: fileName });

        set({
          activeFilePath: filePath,
          activeFileContent: lessonIdentityRegistry.identify(filePath, lessonData),
          activeMindmapContent: null,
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
    openRequestSequence += 1;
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
            id: "1",
            data: { label: tr("mindmap.newBrainstorm") },
            position: { x: 250, y: 150 },
            style: { background: "#38aee6", color: "#06131c", border: "none", borderRadius: "8px", padding: "10px 20px", fontWeight: "bold" },
          },
        ],
        edges: [],
      };

      await writeTextFileAtomic(filePath, JSON.stringify(initialContent, null, 2));
      set({
        activeFilePath: filePath,
        activeFileContent: null,
        activeMindmapContent: initialContent,
        currentView: "mindmap",
      });
      await get().refreshVault();
    } catch (error) {
      console.error("Failed to create mindmap:", error);
      alertT("alerts.createMindmap", { error: String(error) });
    }
  },

  deleteMindmap: async (fileName: string) => {
    const { vaultPath } = get();
    if (!vaultPath) return;
    if (!(await flushBeforeDocumentChange())) return;

    try {
      const mindmapsFolder = await join(vaultPath, "Mindmaps");
      const filePath = await join(mindmapsFolder, ...fileName.split("/").filter(Boolean));
      // Extract just the basename for trash naming (handles nested paths like "Folder/Mindmap.json")
      const baseName = fileName.split("/").pop() || fileName;
      await enqueueDocumentWrite(() =>
        movePathToTrash(vaultPath, filePath, "Mindmaps", baseName),
      );

      const currentActivePath = get().activeFilePath;
      if (currentActivePath && relativePathWithin(currentActivePath, filePath) !== null) {
        set({ activeFilePath: null, activeFileContent: null, activeMindmapContent: null });
      }

      const nextRecents = removeRecentPaths(get().recents, "mindmap", fileName);
      if (nextRecents.length !== get().recents.length) {
        set({ recents: nextRecents });
        persistRecents(nextRecents);
      }

      await get().refreshVault();
    } catch (error) {
      console.error("Failed to delete mindmap:", error);
      alertT("alerts.deleteMindmap", { error: String(error) });
    }
  },

  renameMindmap: async (oldFileName: string, newName: string) => {
    const { vaultPath } = get();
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

      const nextRecents = remapRecentPaths(get().recents, "mindmap", oldFileName, nextFileName);
      set({ recents: nextRecents });
      persistRecents(nextRecents);

      const currentActivePath = get().activeFilePath;
      if (currentActivePath && sameVaultPath(currentActivePath, oldPath)) {
        set({ activeFilePath: newPath });
      }

      await get().refreshVault();
    } catch (error) {
      console.error("Failed to rename mindmap:", error);
      alertT("alerts.renameMindmap", { error: String(error) });
    }
  },

  saveActiveMindmap: async (nodes: FlowNode[], edges: FlowEdge[]): Promise<boolean> => {
    const { activeFilePath, vaultPath } = get();
    if (!activeFilePath || !vaultPath) return true;

    return enqueueDocumentWrite(async () => {
      try {
        const relativeKey = await relativePathForRoot(
          vaultPath,
          "Mindmaps",
          activeFilePath,
        );
        if (!relativeKey) {
          // Defensive guard: never write mindmap JSON over a non-mindmap path.
          return true;
        }
        if (!(await exists(activeFilePath))) {
          console.warn("Mindmap no longer exists; refusing to recreate it:", activeFilePath);
          return false;
        }

        const newMindmapData: MindmapData = {
          version: 1,
          nodes,
          edges,
        };

        await backupDocumentBeforeWrite(vaultPath, activeFilePath);
        await writeTextFileAtomic(activeFilePath, JSON.stringify(newMindmapData, null, 2));

        const mindmapSearchText = buildMindmapSearchText(newMindmapData);
        recordPendingMindmapSearchIndexUpdate(relativeKey, mindmapSearchText);
        set((state) => ({
          mindmapSearchIndex: {
            ...state.mindmapSearchIndex,
            [relativeKey]: mindmapSearchText,
          },
        }));

        // Only update the active-document state if the user is still on this
        // mindmap - an in-flight save must never clobber a newly opened file.
        const currentActivePath = get().activeFilePath;
        if (currentActivePath && sameVaultPath(currentActivePath, activeFilePath)) {
          set({ activeMindmapContent: newMindmapData });
        }
        set({ lastSavedAt: Date.now() });
        return true;
      } catch (error) {
        console.error("Failed to save mindmap:", error);
        alertT("alerts.saveMindmap", { error: String(error) });
        return false;
      }
    });
  },

  saveMindmapAtPath: async (
    filePath: string,
    nodes: FlowNode[],
    edges: FlowEdge[],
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
          const mindmapSearchText = buildMindmapSearchText(nextMindmapData);
          recordPendingMindmapSearchIndexUpdate(relativeKey, mindmapSearchText);
          set((state) => ({
            mindmapSearchIndex: {
              ...state.mindmapSearchIndex,
              [relativeKey]: mindmapSearchText,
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
    const requestId = ++openRequestSequence;
    if (!(await flushBeforeDocumentChange())) return;
    if (requestId !== openRequestSequence) return;

    try {
      const parts = fileName.split("/").filter(Boolean);
      const filePath = await join(vaultPath, "Mindmaps", ...parts);
      const text = await readTextFile(filePath);
      if (requestId !== openRequestSequence) return;

      if (fileName.toLowerCase().endsWith(".json")) {
        const content = JSON.parse(text) as MindmapData;
        if (requestId !== openRequestSequence) return;
        get().addRecent({ type: "mindmap", relativePath: fileName });
        set({
          activeFilePath: filePath,
          activeFileContent: null,
          activeMindmapContent: content,
          currentView: "mindmap",
        });
      }
    } catch (error) {
      console.error("Failed to open mindmap:", error);
    }
  },
});
