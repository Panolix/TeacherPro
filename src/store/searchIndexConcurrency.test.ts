import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const normalize = (path: string) => path.replace(/\\/g, "/").replace(/\/{2,}/g, "/");
  return {
    normalize,
    files: new Map<string, string>(),
    dirs: new Set<string>(),
    readLog: [] as string[],
    completedReads: [] as string[],
    beforeRead: null as null | ((path: string) => Promise<void>),
    ask: vi.fn(async () => true),
    message: vi.fn(async () => "Ok"),
    open: vi.fn(async () => null),
    invoke: vi.fn(async () => undefined),
  };
});

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@tauri-apps/api/path", () => ({
  join: async (...parts: string[]) => mocks.normalize(parts.join("/")),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  ask: mocks.ask,
  message: mocks.message,
  open: mocks.open,
}));
vi.mock("@tauri-apps/plugin-store", () => ({
  load: async () => ({
    get: async () => undefined,
    set: async () => {},
    save: async () => {},
  }),
}));
vi.mock("@tauri-apps/plugin-fs", () => ({
  exists: async (path: string) =>
    mocks.files.has(mocks.normalize(path)) || mocks.dirs.has(mocks.normalize(path)),
  mkdir: async (path: string) => {
    mocks.dirs.add(mocks.normalize(path));
  },
  readDir: async (path: string) => {
    const base = mocks.normalize(path).replace(/\/+$/, "");
    const prefix = `${base}/`;
    const entries = new Map<
      string,
      { name: string; isDirectory: boolean; isFile: boolean; isSymlink: boolean }
    >();
    for (const dir of mocks.dirs) {
      if (!dir.startsWith(prefix)) continue;
      const rest = dir.slice(prefix.length);
      if (!rest) continue;
      const slash = rest.indexOf("/");
      const name = slash >= 0 ? rest.slice(0, slash) : rest;
      entries.set(name, {
        name,
        isDirectory: true,
        isFile: false,
        isSymlink: false,
      });
    }
    for (const file of mocks.files.keys()) {
      if (!file.startsWith(prefix)) continue;
      const rest = file.slice(prefix.length);
      if (!rest) continue;
      const slash = rest.indexOf("/");
      const name = slash >= 0 ? rest.slice(0, slash) : rest;
      const isDirectory = slash >= 0;
      if (!entries.has(name)) {
        entries.set(name, {
          name,
          isDirectory,
          isFile: !isDirectory,
          isSymlink: false,
        });
      }
    }
    return [...entries.values()];
  },
  readTextFile: async (path: string) => {
    const normalized = mocks.normalize(path);
    mocks.readLog.push(normalized);
    if (mocks.beforeRead) await mocks.beforeRead(normalized);
    const text = mocks.files.get(normalized);
    if (text === undefined) throw new Error(`ENOENT: ${normalized}`);
    mocks.completedReads.push(normalized);
    return text;
  },
  writeTextFile: async (path: string, contents: string) => {
    mocks.files.set(mocks.normalize(path), contents);
  },
  rename: async (from: string, to: string) => {
    const source = mocks.normalize(from);
    const target = mocks.normalize(to);
    const value = mocks.files.get(source);
    if (value === undefined) throw new Error(`ENOENT: ${source}`);
    mocks.files.set(target, value);
    mocks.files.delete(source);
  },
  copyFile: async (from: string, to: string) => {
    const value = mocks.files.get(mocks.normalize(from));
    if (value === undefined) throw new Error(`ENOENT: ${from}`);
    mocks.files.set(mocks.normalize(to), value);
  },
  remove: async (path: string) => {
    mocks.files.delete(mocks.normalize(path));
  },
}));

import { bumpSearchIndexBuildVersion } from "./helpers";
import { useAppStore, type LessonData, type MindmapData } from "../store";

const VAULT = "/vault";
const LESSONS_DIR = "/vault/Lesson Plans";
const MINDMAPS_DIR = "/vault/Mindmaps";

function lesson(
  id: string,
  topic: string,
  body: string,
  calendarOrder: number,
): LessonData {
  return {
    version: 1,
    id,
    notes: `${topic} notes`,
    metadata: {
      createdAt: "2026-01-01T12:00:00.000Z",
      plannedFor: `2026-01-0${calendarOrder}T12:00:00.000Z`,
      subject: `${topic} subject`,
      className: "9a",
      period: "1",
      room: "101",
      topic,
      calendarOrder,
    },
    content: {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: body }] },
      ],
    },
  };
}

function mindmap(label: string): MindmapData {
  return {
    version: 1,
    nodes: [
      {
        id: "n1",
        position: { x: 0, y: 0 },
        data: { label },
      } as MindmapData["nodes"][number],
    ],
    edges: [],
  };
}

const lessonA = lesson("a", "Algebra", "Original Lesson A body", 1);
const lessonB = lesson("b", "Biology", "Original Lesson B body", 2);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.files.clear();
  mocks.dirs.clear();
  mocks.readLog = [];
  mocks.completedReads = [];
  mocks.beforeRead = null;
  bumpSearchIndexBuildVersion();
  for (const folder of ["Lesson Plans", "Mindmaps", "Materials", "Exports", "Trash"]) {
    mocks.dirs.add(`${VAULT}/${folder}`);
  }
  vi.stubGlobal("localStorage", {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  });
  useAppStore.setState(
    {
      ...useAppStore.getInitialState(),
      vaultPath: VAULT,
      trashAutoClearDays: null,
    },
    true,
  );
});

function setLessonFile(relativePath: string, data: LessonData) {
  mocks.files.set(`${LESSONS_DIR}/${relativePath}`, JSON.stringify(data));
}

function setMindmapFile(relativePath: string, data: MindmapData) {
  mocks.files.set(`${MINDMAPS_DIR}/${relativePath}`, JSON.stringify(data));
}

describe("background search-index builds", () => {
  it("keeps the full vault index and overlays saves that land mid-build", async () => {
    const lessonC = lesson("c", "Chemistry", "Original Lesson C body", 3);
    setLessonFile("A.json", lessonA);
    setLessonFile("B.json", lessonB);
    setLessonFile("C.json", lessonC);
    setMindmapFile("M.json", mindmap("Original M label"));
    setMindmapFile("M2.json", mindmap("Untouched M2 label"));
    useAppStore.setState({
      activeFilePath: `${LESSONS_DIR}/A.json`,
      activeFileContent: JSON.parse(JSON.stringify(lessonA)) as LessonData,
    });

    let blockCStarted = false;
    let releaseC!: () => void;
    const cGate = new Promise<void>((resolve) => {
      releaseC = resolve;
    });
    mocks.beforeRead = async (path) => {
      if (path === `${LESSONS_DIR}/C.json`) {
        blockCStarted = true;
        await cGate;
      }
    };

    await useAppStore.getState().refreshVault();
    await vi.waitFor(() => {
      expect(blockCStarted).toBe(true);
      expect(mocks.completedReads).toContain(`${LESSONS_DIR}/A.json`);
      expect(mocks.completedReads).toContain(`${LESSONS_DIR}/B.json`);
      expect(mocks.completedReads).toContain(`${MINDMAPS_DIR}/M.json`);
    });

    const savedContent = {
      type: "doc" as const,
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Updated A body" }] },
      ],
    };
    await expect(
      useAppStore.getState().saveActiveLesson(
        savedContent,
        {
          subject: "Mathematics",
          className: "9b",
          period: "4",
          room: "999",
          topic: "Updated A",
          plannedFor: "2026-02-02T12:00:00.000Z",
        },
        "updated A notes",
      ),
    ).resolves.toBe(true);
    await expect(
      useAppStore.getState().saveMindmapAtPath(
        `${MINDMAPS_DIR}/M.json`,
        mindmap("Updated M label").nodes,
        [],
        { silent: true },
      ),
    ).resolves.toBe(true);

    // The saved lesson is already patched into live state before the blocked
    // full build completes.
    expect(useAppStore.getState().isSearchIndexing).toBe(true);
    expect(useAppStore.getState().lessonTopicIndex["A.json"]).toBe("Updated A");

    releaseC();
    await vi.waitFor(() => {
      expect(useAppStore.getState().isSearchIndexing).toBe(false);
    });

    const state = useAppStore.getState();
    expect(Object.keys(state.lessonSearchIndex).sort()).toEqual([
      "A.json",
      "B.json",
      "C.json",
    ]);
    expect(state.lessonSearchIndex["B.json"]).toContain("original lesson b body");
    expect(state.lessonSearchIndex["C.json"]).toContain("original lesson c body");
    expect(state.lessonSearchIndex["A.json"]).toContain("updated a body");
    expect(state.lessonSearchIndex["A.json"]).toContain("updated a notes");
    expect(state.lessonSearchIndex["A.json"]).not.toContain("original lesson a body");

    expect(state.lessonSubjectIndex["A.json"]).toBe("Mathematics");
    expect(state.lessonClassIndex["A.json"]).toBe("9b");
    expect(state.lessonPeriodIndex["A.json"]).toBe("4");
    expect(state.lessonRoomIndex["A.json"]).toBe("999");
    expect(state.lessonTopicIndex["A.json"]).toBe("Updated A");
    expect(state.lessonPlannedDateIndex["A.json"]).toBe("2026-02-02T12:00:00.000Z");
    expect(state.lessonSubjectIndex["B.json"]).toBe("Biology subject");
    expect(state.lessonTopicIndex["C.json"]).toBe("Chemistry");
    expect(state.lessonCalendarOrderIndex).toMatchObject({
      "A.json": 1,
      "B.json": 2,
      "C.json": 3,
    });

    expect(Object.keys(state.mindmapSearchIndex).sort()).toEqual([
      "M.json",
      "M2.json",
    ]);
    expect(state.mindmapSearchIndex["M.json"]).toContain("updated m label");
    expect(state.mindmapSearchIndex["M.json"]).not.toContain("original m label");
    expect(state.mindmapSearchIndex["M2.json"]).toContain("untouched m2 label");
  });

  it("lets a newer full refresh supersede an older build without stale publishing", async () => {
    setLessonFile("A.json", lessonA);
    setLessonFile("B.json", lessonB);

    let firstBBlocked = false;
    let releaseFirstB!: () => void;
    const firstBGate = new Promise<void>((resolve) => {
      releaseFirstB = resolve;
    });
    let bReads = 0;
    mocks.beforeRead = async (path) => {
      if (path === `${LESSONS_DIR}/B.json`) {
        bReads += 1;
        if (bReads === 1) {
          firstBBlocked = true;
          await firstBGate;
        }
      }
    };

    await useAppStore.getState().refreshVault();
    await vi.waitFor(() => {
      expect(firstBBlocked).toBe(true);
      expect(mocks.completedReads).toContain(`${LESSONS_DIR}/A.json`);
    });

    // Change the vault before the replacement refresh starts; only the newer
    // full build should win once the older blocked read is released.
    setLessonFile(
      "A.json",
      lesson("a", "Replacement Algebra", "Replacement A body", 1),
    );
    await useAppStore.getState().refreshVault();
    await vi.waitFor(() => {
      expect(useAppStore.getState().isSearchIndexing).toBe(false);
    });
    expect(useAppStore.getState().lessonSearchIndex["A.json"]).toContain(
      "replacement a body",
    );

    releaseFirstB();
    await Promise.resolve();
    await Promise.resolve();
    expect(useAppStore.getState().isSearchIndexing).toBe(false);
    expect(useAppStore.getState().lessonSearchIndex["A.json"]).toContain(
      "replacement a body",
    );
    expect(useAppStore.getState().lessonSearchIndex["B.json"]).toContain(
      "original lesson b body",
    );
  });
});
