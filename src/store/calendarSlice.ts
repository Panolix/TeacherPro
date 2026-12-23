import { exists, readTextFile } from "@tauri-apps/plugin-fs";
import { join } from "@tauri-apps/api/path";
import { parseIsoToLocalDate } from "../utils/dates";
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

function lessonDayKey(relativePath: string, plannedFor: unknown): string {
  if (typeof plannedFor === "string" && plannedFor.trim()) {
    const parsed = parseIsoToLocalDate(plannedFor);
    if (parsed) {
      const year = String(parsed.getFullYear()).padStart(4, "0");
      const month = String(parsed.getMonth() + 1).padStart(2, "0");
      const day = String(parsed.getDate()).padStart(2, "0");
      return `${year}-${month}-${day}`;
    }
  }
  const match = relativePath.match(/\d{4}-\d{2}-\d{2}/);
  return match ? match[0] : "";
}

export const createCalendarSlice: AppSlice<CalendarSlice> = (set, get) => ({
  lessonPlannedDateIndex: {},
  lessonCalendarOrderIndex: {},

  rescheduleLesson: async (
    fileName: string,
    plannedDate: Date,
    options?: { skipRefresh?: boolean },
  ) => {
    const { vaultPath, lessonSubjectIndex, subjects } = get();
    if (!vaultPath) return null;
    if (!(await flushBeforeDocumentChange())) return null;

    try {
      const lessonPlansFolder = await join(vaultPath, "Lesson Plans");
      const sourcePath = await join(lessonPlansFolder, ...fileName.split("/").filter(Boolean));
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

      if (!options?.skipRefresh) {
        await get().refreshVault();
      }
      return extractBaseName(sourcePath);
    } catch (error) {
      console.error("Failed to reschedule lesson:", error);
      alertT("alerts.rescheduleLesson", { error: String(error) });
      return null;
    }
  },

  reorderCalendarLessons: async (orderedRelativePaths) => {
    const { vaultPath } = get();
    if (!vaultPath || orderedRelativePaths.length === 0) return;
    if (!(await flushBeforeDocumentChange())) return;

    const lessonPlansFolder = await join(vaultPath, "Lesson Plans");
    const updates: Record<string, number> = {};
    const dayCounters = new Map<string, number>();
    let activeUpdate: {
      filePath: string;
      documentId: string | null;
      calendarOrder: number;
    } | null = null;

    try {
      for (const relativePath of orderedRelativePaths) {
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
          // Cross-day drops pass source-day and target-day paths together;
          // each day's calendarOrder must start at 0 independently.
          const dayKey = lessonDayKey(relativePath, parsed.metadata?.plannedFor);
          const order = dayCounters.get(dayKey) ?? 0;
          dayCounters.set(dayKey, order + 1);
          const updated: LessonData = {
            ...parsed,
            metadata: {
              ...parsed.metadata,
              calendarOrder: order,
            },
          };
          if (parsed.metadata?.calendarOrder === order) {
            // Nothing to persist; still update the in-memory index below.
            return updated;
          }
          await backupDocumentBeforeWrite(vaultPath, filePath);
          await writeTextFileAtomic(filePath, JSON.stringify(updated, null, 2));
          return updated;
        });
        if (!nextLessonData) continue;

        updates[relativePath] = nextLessonData.metadata.calendarOrder ?? 0;
        const currentActivePath = get().activeFilePath;
        const currentActiveContent = get().activeFileContent;
        if (
          currentActivePath &&
          currentActiveContent &&
          sameVaultPath(currentActivePath, filePath)
        ) {
          activeUpdate = {
            filePath,
            documentId: currentActiveContent.id ?? null,
            calendarOrder: nextLessonData.metadata.calendarOrder ?? 0,
          };
        }
      }

      set((state) => {
        const lessonCalendarOrderIndex = {
          ...state.lessonCalendarOrderIndex,
          ...updates,
        };
        if (!activeUpdate) return { lessonCalendarOrderIndex };

        const liveContent = state.activeFileContent;
        const activeStillMatches =
          !!liveContent &&
          !!state.activeFilePath &&
          sameVaultPath(state.activeFilePath, activeUpdate.filePath) &&
          (liveContent.id ?? null) === activeUpdate.documentId;
        if (!activeStillMatches) return { lessonCalendarOrderIndex };

        return {
          lessonCalendarOrderIndex,
          activeFileContent: {
            ...liveContent,
            metadata: {
              ...liveContent.metadata,
              calendarOrder: activeUpdate.calendarOrder,
            },
          },
        };
      });

      // Rebuild the metadata index from disk. This also invalidates any
      // in-flight index build from a just-finished reschedule.
      await get().refreshVault();
    } catch (error) {
      console.error("Failed to reorder calendar lessons:", error);
      alertT("alerts.reorderLessons", { error: String(error) });
    }
  },
});
