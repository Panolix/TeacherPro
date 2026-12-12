// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { create } from "zustand";

const mocks = vi.hoisted(() => ({
  files: new Map<string, string>(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => {}) }));
vi.mock("@tauri-apps/api/path", () => ({
  join: vi.fn(async (...parts: string[]) => parts.join("/").replace(/\/+/g, "/")),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn(async () => true) }));
vi.mock("@tauri-apps/plugin-fs", () => ({
  exists: vi.fn(async (p: string) => mocks.files.has(p)),
  readTextFile: vi.fn(async (p: string) => {
    const v = mocks.files.get(p);
    if (v === undefined) throw new Error(`ENOENT: ${p}`);
    return v;
  }),
  writeTextFile: vi.fn(async (p: string, contents: string) => {
    mocks.files.set(p, contents);
  }),
  rename: vi.fn(async (from: string, to: string) => {
    const v = mocks.files.get(from);
    if (v === undefined) throw new Error(`ENOENT: ${from}`);
    mocks.files.set(to, v);
    mocks.files.delete(from);
  }),
  mkdir: vi.fn(async () => {}),
  readDir: vi.fn(async () => []),
  remove: vi.fn(async (p: string) => {
    mocks.files.delete(p);
  }),
  copyFile: vi.fn(async () => {}),
}));
vi.mock("@tauri-apps/plugin-store", () => ({
  load: vi.fn(async () => ({
    get: async () => undefined,
    set: async () => {},
    save: async () => {},
  })),
}));
vi.mock("../utils/closeFlush", () => ({
  flushOpenDocuments: vi.fn(async () => ({ ok: true })),
}));

import { createAiSlice } from "./aiSlice";
import { createCalendarSlice } from "./calendarSlice";
import type { AiSlice, AppState, CalendarSlice, UiSlice } from "./types";
import { createUiSlice } from "./uiSlice";

function createUiTestStore() {
  return create<UiSlice>()((set, get, store) =>
    createUiSlice(
      set as never,
      get as never,
      store as never,
    ),
  );
}

function createAiTestStore() {
  return create<AiSlice>()((set, get, store) =>
    createAiSlice(
      set as never,
      get as never,
      store as never,
    ),
  );
}

beforeEach(() => {
  mocks.files.clear();
  localStorage.clear();
  vi.clearAllMocks();
});

describe("uiSlice reducers", () => {
  it("clamps zoom bounds, body row defaults, and enforces fixed paper tones", () => {
    const store = createUiTestStore();

    store.getState().setLessonZoomFixed(0.1);
    expect(store.getState().lessonZoomMode).toBe("fixed");
    expect(store.getState().lessonZoomFixed).toBe(0.5);

    store.getState().setLessonZoomFixed(9);
    expect(store.getState().lessonZoomFixed).toBe(2.0);

    store.getState().setDefaultLessonTableBodyRows(99);
    expect(store.getState().defaultLessonTableBodyRows).toBe(12);
    store.getState().setDefaultLessonTableBodyRows(-5);
    expect(store.getState().defaultLessonTableBodyRows).toBe(1);

    store.getState().setLessonPaperTone("dark" as never);
    store.getState().setMindmapPaperTone("light" as never);
    expect(store.getState().lessonPaperTone).toBe("light");
    expect(store.getState().mindmapPaperTone).toBe("dark");
  });

  it("deduplicates and caps recent items at 20", () => {
    const store = createUiTestStore();
    for (let i = 1; i <= 25; i += 1) {
      store.getState().addRecent({
        type: "lesson",
        relativePath: `L${i}.json`,
      });
    }
    expect(store.getState().recents).toHaveLength(20);
    expect(store.getState().recents[0].relativePath).toBe("L25.json");

    store.getState().addRecent({
      type: "lesson",
      relativePath: "L10.json",
    });
    expect(store.getState().recents).toHaveLength(20);
    expect(store.getState().recents[0].relativePath).toBe("L10.json");

    store.getState().clearRecents();
    expect(store.getState().recents).toEqual([]);
  });
});

describe("aiSlice reducers", () => {
  it("validates supported context sizes and updates active RAG scopes", () => {
    const store = createAiTestStore();

    store.getState().setAiV3ContextSize(16384);
    expect(store.getState().aiV3ContextSize).toBe(16384);

    store.getState().setAiV3ContextSize(12345);
    expect(store.getState().aiV3ContextSize).toBeNull();

    expect(store.getState().aiRagRerankEnabled).toBe(false);
    store.getState().setAiRagRerankEnabled(true);
    expect(store.getState().aiRagRerankEnabled).toBe(true);

    store.getState().setActiveChatDb("History");
    store.getState().setActiveChatGrade("9a");
    store.getState().setActiveChatTopic("Rome");
    store.getState().setActiveChatFile("notes.pdf");

    expect(store.getState().activeChatDb).toBe("History");
    expect(store.getState().activeChatGrade).toBe("9a");
    expect(store.getState().activeChatTopic).toBe("Rome");
    expect(store.getState().activeChatFile).toBe("notes.pdf");
  });
});

describe("calendarSlice reducers", () => {
  it("reorders lessons and updates persisted metadata order and activeFileContent", async () => {
    const lessonA = "/vault/Lesson Plans/A.json";
    const lessonB = "/vault/Lesson Plans/B.json";
    mocks.files.set(lessonA, JSON.stringify({ version: 1, metadata: { topic: "A", createdAt: "t" }, content: {} }));
    mocks.files.set(lessonB, JSON.stringify({ version: 1, metadata: { topic: "B", createdAt: "t" }, content: {} }));

    const refreshVault = vi.fn(async () => {});
    const store = create<CalendarSlice & Pick<AppState, "vaultPath" | "activeFilePath" | "activeFileContent" | "refreshVault">>()((set, get, api) => ({
      vaultPath: "/vault",
      activeFilePath: lessonB,
      activeFileContent: null,
      refreshVault,
      ...createCalendarSlice(set as never, get as never, api as never),
    }));

    await store.getState().reorderCalendarLessons(["B.json", "A.json"]);

    expect(store.getState().lessonCalendarOrderIndex).toEqual({
      "B.json": 0,
      "A.json": 1,
    });
    expect(JSON.parse(mocks.files.get(lessonB)!).metadata.calendarOrder).toBe(0);
    expect(JSON.parse(mocks.files.get(lessonA)!).metadata.calendarOrder).toBe(1);
    expect(store.getState().activeFileContent?.metadata.calendarOrder).toBe(0);
    expect(refreshVault).toHaveBeenCalledTimes(1);
  });
});
