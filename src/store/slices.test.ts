// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { create } from "zustand";

const mocks = vi.hoisted(() => ({
  files: new Map<string, string>(),
  failRenameWhen: null as null | ((from: string, to: string) => boolean),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => {}) }));
vi.mock("@tauri-apps/api/path", () => ({
  join: vi.fn(async (...parts: string[]) => parts.join("/").replace(/\/+/g, "/")),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  ask: vi.fn(async () => true),
  message: vi.fn(async () => "Ok"),
}));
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
    if (mocks.failRenameWhen?.(from, to)) {
      throw new Error(`Injected rename failure: ${from}`);
    }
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

import { flushOpenDocuments } from "../utils/closeFlush";
import { enqueueDocumentWrite, waitForDocumentWrites } from "../utils/documentWriteQueue";
import { createAiSlice } from "./aiSlice";
import { createCalendarSlice } from "./calendarSlice";
import { createEditorSlice } from "./editorSlice";
import type { AiSlice, AppState, CalendarSlice, EditorSlice, LessonData, UiSlice, VaultSlice } from "./types";
import { createUiSlice } from "./uiSlice";
import { createVaultSlice } from "./vaultSlice";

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
  mocks.failRenameWhen = null;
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

  it("ignores non-array stored recents and drops malformed entries", () => {
    localStorage.setItem("tp-recents", JSON.stringify({ type: "lesson", relativePath: "A.json" }));
    expect(createUiTestStore().getState().recents).toEqual([]);

    localStorage.setItem("tp-recents", "null");
    expect(createUiTestStore().getState().recents).toEqual([]);

    localStorage.setItem(
      "tp-recents",
      JSON.stringify([
        { type: "lesson", relativePath: "A.json", openedAt: 10 },
        { type: "mindmap", relativePath: 42, openedAt: 11 },
        { type: "material", relativePath: "B.pdf", openedAt: 12 },
        null,
        { type: "mindmap", relativePath: "M.json", openedAt: 13 },
      ]),
    );
    expect(createUiTestStore().getState().recents).toEqual([
      { type: "lesson", relativePath: "A.json", openedAt: 10 },
      { type: "mindmap", relativePath: "M.json", openedAt: 13 },
    ]);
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

    expect(store.getState().aiRagEmbedderId).toBe("granite-embedding-311m-multilingual-r2-q8");
    store.getState().setAiRagEmbedderId("bge-m3-int8");
    expect(store.getState().aiRagEmbedderId).toBe("bge-m3-int8");
    store.getState().setAiRagEmbedderId(null);
    expect(store.getState().aiRagEmbedderId).toBeNull();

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
    const activeB: LessonData = {
      version: 1,
      id: "lesson-b",
      metadata: { createdAt: "t", plannedFor: null, subject: "", topic: "B" },
      content: { type: "doc", content: [] },
    };
    mocks.files.set(lessonB, JSON.stringify(activeB));

    const refreshVault = vi.fn(async () => {});
    const store = create<CalendarSlice & Pick<AppState, "vaultPath" | "activeFilePath" | "activeFileContent" | "refreshVault">>()((set, get, api) => ({
      vaultPath: "/vault",
      activeFilePath: lessonB,
      activeFileContent: activeB,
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
    expect(
      [...mocks.files.keys()].some((p) => p.includes("/.teacherpro/document-backups/")),
    ).toBe(true);
  });

  it("reads and writes reordered lessons inside the serialized document queue", async () => {
    const lessonA = "/vault/Lesson Plans/A.json";
    mocks.files.set(
      lessonA,
      JSON.stringify({
        version: 1,
        metadata: { topic: "A", createdAt: "t", calendarOrder: 0 },
        notes: "old notes",
        content: {},
      }),
    );
    const refreshVault = vi.fn(async () => {});
    const store = create<CalendarSlice & Pick<AppState, "vaultPath" | "activeFilePath" | "activeFileContent" | "refreshVault">>()((set, get, api) => ({
      vaultPath: "/vault",
      activeFilePath: null,
      activeFileContent: null,
      refreshVault,
      ...createCalendarSlice(set as never, get as never, api as never),
    }));

    // Simulate an autosave already in flight for the same lesson. The reorder
    // must read the file only after that save finishes, not from a stale snapshot.
    const inFlightSave = enqueueDocumentWrite(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      const current = JSON.parse(mocks.files.get(lessonA)!);
      current.notes = "newer autosave";
      mocks.files.set(lessonA, JSON.stringify(current));
    });

    await store.getState().reorderCalendarLessons(["A.json"]);
    await inFlightSave;
    await waitForDocumentWrites();

    const saved = JSON.parse(mocks.files.get(lessonA)!);
    expect(saved.metadata.calendarOrder).toBe(0);
    expect(saved.notes).toBe("newer autosave");
  });
});

describe("editorSlice bulk delete", () => {
  it("flushes and refreshes once, moves sequentially, and reports partial failures", async () => {
    const lessonNames = ["A.json", "B.json", "C.json"];
    for (const fileName of lessonNames) {
      mocks.files.set(
        `/vault/Lesson Plans/${fileName}`,
        JSON.stringify({
          version: 1,
          id: `id-${fileName}`,
          metadata: { topic: fileName, createdAt: "t", plannedFor: null, subject: "" },
          notes: `notes-${fileName}`,
          content: { type: "doc", content: [] },
        }),
      );
    }
    mocks.failRenameWhen = (from) => from === "/vault/Lesson Plans/B.json";

    const refreshVault = vi.fn(async () => {});
    const store = create<
      EditorSlice &
        Pick<
          AppState,
          | "vaultPath"
          | "activeFilePath"
          | "activeFileContent"
          | "activeMindmapContent"
          | "recents"
          | "refreshVault"
        >
    >()((set, get, api) => ({
      vaultPath: "/vault",
      recents: [],
      refreshVault,
      ...createEditorSlice(set as never, get as never, api as never),
    }));
    store.setState({
      activeFilePath: "/vault/Lesson Plans/A.json",
      recents: [
        { type: "lesson", relativePath: "A.json", openedAt: 1 },
        { type: "lesson", relativePath: "B.json", openedAt: 2 },
      ],
    });

    const results = await store.getState().deleteLessons(["A.json", "B.json", "C.json"]);

    expect(results).toEqual([
      { fileName: "A.json", deleted: true },
      { fileName: "B.json", deleted: false },
      { fileName: "C.json", deleted: true },
    ]);
    expect(flushOpenDocuments).toHaveBeenCalledTimes(1);
    expect(refreshVault).toHaveBeenCalledTimes(1);

    expect(mocks.files.has("/vault/Lesson Plans/A.json")).toBe(false);
    expect(mocks.files.has("/vault/Lesson Plans/B.json")).toBe(true);
    expect(mocks.files.has("/vault/Lesson Plans/C.json")).toBe(false);

    const trashFiles = [...mocks.files.keys()].filter((path) =>
      path.startsWith("/vault/Trash/Lesson Plans/"),
    );
    expect(trashFiles.some((path) => path.endsWith("-A.json"))).toBe(true);
    expect(trashFiles.some((path) => path.endsWith("-B.json"))).toBe(false);
    expect(trashFiles.some((path) => path.endsWith("-C.json"))).toBe(true);
    expect(
      JSON.parse(mocks.files.get(trashFiles.find((path) => path.endsWith("-A.json"))!)!),
    ).toMatchObject({ id: "id-A.json", notes: "notes-A.json" });
    expect(
      JSON.parse(mocks.files.get(trashFiles.find((path) => path.endsWith("-C.json"))!)!),
    ).toMatchObject({ id: "id-C.json", notes: "notes-C.json" });

    const manifest = JSON.parse(mocks.files.get("/vault/.teacherpro/trash.json")!) as {
      entries: Array<{ originalRelativePath: string; section: string }>;
    };
    expect(manifest.entries.map((entry) => entry.originalRelativePath)).toEqual([
      "A.json",
      "C.json",
    ]);
    expect(manifest.entries.every((entry) => entry.section === "Lesson Plans")).toBe(true);

    expect(store.getState().activeFilePath).toBeNull();
    expect(store.getState().recents.map((item) => item.relativePath)).toEqual(["B.json"]);
  });
});

describe("editorSlice duplicateLesson", () => {
  it("keeps subfolder-qualified lessons in their folder and suffixes collisions", async () => {
    const sourcePath = "/vault/Lesson Plans/Math/Algebra.json";
    mocks.files.set(
      sourcePath,
      JSON.stringify({ version: 1, metadata: { topic: "Algebra", createdAt: "t" }, content: {} }),
    );
    const refreshVault = vi.fn(async () => {});
    const store = create<EditorSlice & Pick<AppState, "vaultPath" | "currentView" | "refreshVault">>()((set, get, api) => ({
      vaultPath: "/vault",
      currentView: "calendar",
      refreshVault,
      ...createEditorSlice(set as never, get as never, api as never),
    }));

    await store.getState().duplicateLesson("Math/Algebra.json");
    expect(mocks.files.has("/vault/Lesson Plans/Math/Algebra (Copy).json")).toBe(true);

    await store.getState().duplicateLesson("Math/Algebra.json");
    expect(mocks.files.has("/vault/Lesson Plans/Math/Algebra (Copy)-1.json")).toBe(true);
  });
});

describe("editorSlice recents", () => {
  it("remaps mindmap recents and persists them on rename", async () => {
    mocks.files.set("/vault/Mindmaps/Old.json", JSON.stringify({ version: 1, nodes: [], edges: [] }));
    const refreshVault = vi.fn(async () => {});
    const store = create<EditorSlice & Pick<AppState, "vaultPath" | "activeFilePath" | "recents" | "refreshVault">>()((set, get, api) => ({
      vaultPath: "/vault",
      recents: [],
      refreshVault,
      ...createEditorSlice(set as never, get as never, api as never),
    }));

    store.setState({
      recents: [
        { type: "mindmap", relativePath: "Old.json", openedAt: 1 },
        { type: "mindmap", relativePath: "Folder/Old.json", openedAt: 2 },
        { type: "lesson", relativePath: "Old.json", openedAt: 3 },
      ],
    });

    await store.getState().renameMindmap("Old.json", "New");

    const expected = [
      { type: "mindmap", relativePath: "New.json", openedAt: 1 },
      { type: "mindmap", relativePath: "Folder/Old.json", openedAt: 2 },
      { type: "lesson", relativePath: "Old.json", openedAt: 3 },
    ];
    expect(store.getState().recents).toEqual(expected);
    expect(JSON.parse(localStorage.getItem("tp-recents")!)).toEqual(expected);
  });
});

describe("vaultSlice recents", () => {
  it("does not remap mindmap recents when renaming or moving Materials files", async () => {
    mocks.files.set("/vault/Materials/Notes.json", "{}");
    const refreshVault = vi.fn(async () => {});
    const store = create<VaultSlice & Pick<AppState, "vaultPath" | "activeFilePath" | "recents" | "refreshVault">>()((set, get, api) => ({
      ...createVaultSlice(set as never, get as never, api as never),
      vaultPath: "/vault",
      activeFilePath: null,
      recents: [],
      refreshVault,
    }));
    const initialRecents = [
      { type: "mindmap" as const, relativePath: "Notes.json", openedAt: 1 },
      { type: "lesson" as const, relativePath: "Notes.json", openedAt: 2 },
    ];
    store.setState({ recents: initialRecents });

    await store.getState().renameVaultPath("Materials", "Notes.json", "Renamed.json");
    expect(store.getState().recents).toEqual(initialRecents);

    mocks.files.set("/vault/Materials/Notes.json", "{}");
    await store.getState().moveVaultPath("Materials", "Notes.json", "Sub");
    expect(store.getState().recents).toEqual(initialRecents);
  });
});
