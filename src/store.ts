import { create } from "zustand";
import { bindStoreAccessors } from "./store/helpers";
import { createAiSlice } from "./store/aiSlice";
import { createCalendarSlice } from "./store/calendarSlice";
import { createEditorSlice } from "./store/editorSlice";
import { type AppState } from "./store/types";
import { createUiSlice } from "./store/uiSlice";
import { createVaultSlice } from "./store/vaultSlice";

export {
  AI_CONTEXT_SIZES,
  type AccentColor,
  type ChatContextBudget,
  type ChatMessage,
  type DebugEventEntry,
  type DraggedMaterialRef,
  type LessonData,
  type LessonMetadata,
  type MaterialEntry,
  type MindmapData,
  type PaperTone,
  type PendingMaterialDropRef,
  type RecentItem,
  type ScoredChunk,
  type SidebarSectionKey,
  type SubjectConfig,
  type SubjectDbFile,
  type SubjectDbGrade,
  type SubjectDbInfo,
  type SubjectDbTopic,
  type ThemeMode,
  type VaultRoot,
} from "./store/types";

export const useAppStore = create<AppState>((...args) => ({
  ...createUiSlice(...args),
  ...createAiSlice(...args),
  ...createVaultSlice(...args),
  ...createEditorSlice(...args),
  ...createCalendarSlice(...args),
}));

bindStoreAccessors({
  getLanguage: () => useAppStore.getState().language,
  getIsInitialized: () => useAppStore.getState().isInitialized,
});
