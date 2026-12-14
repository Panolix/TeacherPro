import { exists, readTextFile } from "@tauri-apps/plugin-fs";
import { join } from "@tauri-apps/api/path";
import { enqueueDocumentWrite } from "../utils/documentWriteQueue";
import {
  alertT,
  backupDocumentBeforeWrite,
  createPlannedForIso,
  extractBaseName,
  fallbackSubjectFromLessonFileName,
  flushBeforeDocumentChange,
  normalizeLessonMetadata,
  sameVaultPath,
  writeTextFileAtomic,
} from "./helpers";
import type { AppSlice, CalendarSlice, LessonData, LessonMetadata } from "./types";

export const createCalendarSlice: AppSlice<CalendarSlice> = (set, get) => ({
  lessonPlannedDateIndex: {},
  lessonCalendarOrderIndex: {},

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

        // Read, mutate and write inside the serialized queue so an in-flight
        // autosave cannot be overwritten with an older snapshot of the file.
        const nextLessonData = await enqueueDocumentWrite(async (): Promise<LessonData | null> => {
          if (!(await exists(filePath))) return null;
          const parsed = JSON.parse(await readTextFile(filePath)) as LessonData;
          const updated: LessonData = {
            ...parsed,
            metadata: {
              ...parsed.metadata,
              calendarOrder: order,
            },
          };
          await writeTextFileAtomic(filePath, JSON.stringify(updated, null, 2));
          return updated;
        });
        if (!nextLessonData) continue;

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
});
