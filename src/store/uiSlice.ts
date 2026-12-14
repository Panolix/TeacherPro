import {
  clampDefaultLessonTableBodyRows,
  DEFAULT_UI_SETTINGS,
  flushBeforeDocumentChange,
  persistUiSettings,
} from "./helpers";
import type { AppSlice, DebugEventEntry, RecentItem, UiSlice } from "./types";

const RECENT_TYPES: ReadonlySet<string> = new Set(["lesson", "mindmap"]);

function parseStoredRecents(raw: string | null): RecentItem[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is RecentItem => {
      if (!item || typeof item !== "object") return false;
      const candidate = item as Record<string, unknown>;
      return (
        typeof candidate.type === "string" &&
        RECENT_TYPES.has(candidate.type) &&
        typeof candidate.relativePath === "string" &&
        candidate.relativePath.length > 0 &&
        typeof candidate.openedAt === "number" &&
        Number.isFinite(candidate.openedAt)
      );
    });
  } catch {
    return [];
  }
}

export const createUiSlice: AppSlice<UiSlice> = (set, get) => ({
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
  trashAutoClearDays: DEFAULT_UI_SETTINGS.trashAutoClearDays,
  language: DEFAULT_UI_SETTINGS.language,
  debugEvents: [],
  draggedMaterial: null,
  pendingMaterialDrop: null,
  currentView: "editor",
  recents: (() => {
    try {
      return parseStoredRecents(localStorage.getItem("tp-recents"));
    } catch {
      /* ignore unavailable or corrupt stored recents */
      return [];
    }
  })(),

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
  setTrashAutoClearDays: (days) => {
    const validDays = days === null ? null : Math.max(1, Math.floor(days));
    set({ trashAutoClearDays: validDays });
    void persistUiSettings({ trashAutoClearDays: validDays });
  },
  setLanguage: (language) => {
    set({ language });
    void persistUiSettings({ language });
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

  // ===== Recents =====
  addRecent: (item) => {
    const next: RecentItem = { ...item, openedAt: Date.now() };
    const filtered = get().recents.filter(
      (r) => !(r.type === item.type && r.relativePath === item.relativePath),
    );
    const merged = [next, ...filtered].slice(0, 20);
    set({ recents: merged });
    try {
      localStorage.setItem("tp-recents", JSON.stringify(merged));
    } catch {
      /* ignore localStorage quota/availability errors */
    }
  },

  clearRecents: () => {
    set({ recents: [] });
    try {
      localStorage.removeItem("tp-recents");
    } catch {
      /* ignore localStorage availability errors */
    }
  },
});
