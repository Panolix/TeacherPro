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
vi.mock("@tauri-apps/plugin-dialog", () => ({
  ask: vi.fn(async () => true),
  message: vi.fn(async () => "Ok"),
  open: vi.fn(async () => null),
}));
vi.mock("@tauri-apps/plugin-fs", () => ({
  exists: vi.fn(async (p: string) => mocks.files.has(p)),
  readDir: vi.fn(async () => []),
  readTextFile: vi.fn(async (p: string) => {
    const value = mocks.files.get(p);
    if (value === undefined) throw new Error(`ENOENT: ${p}`);
    return value;
  }),
  writeTextFile: vi.fn(async (p: string, contents: string) => {
    mocks.files.set(p, contents);
  }),
  rename: vi.fn(async (from: string, to: string) => {
    const value = mocks.files.get(from);
    if (value === undefined) throw new Error(`ENOENT: ${from}`);
    mocks.files.set(to, value);
    mocks.files.delete(from);
  }),
  mkdir: vi.fn(async () => {}),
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

import { ask } from "@tauri-apps/plugin-dialog";
import { flushOpenDocuments } from "../utils/closeFlush";
import { waitForDocumentWrites } from "../utils/documentWriteQueue";
import { bindStoreAccessors } from "./helpers";
import type { AppState, MaterialEntry, VaultSlice } from "./types";
import { createVaultSlice } from "./vaultSlice";

bindStoreAccessors({
  getLanguage: () => "en",
  getIsInitialized: () => true,
});

function fileEntry(name: string, relativePath = name): MaterialEntry {
  return { name, relativePath, isDirectory: false, children: [] };
}

function folderEntry(name: string, children: MaterialEntry[]): MaterialEntry {
  return { name, relativePath: name, isDirectory: true, children };
}

function lessonWithMaterial(path: string) {
  return {
    version: 1,
    metadata: { createdAt: "t", plannedFor: null, subject: "Biology", topic: "Cells" },
    content: {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "materialLink", attrs: { fileName: "Unit.pdf", filePath: path } }],
        },
      ],
    },
  };
}

function mindmapWithMaterial(path: string) {
  return {
    version: 1,
    nodes: [
      {
        id: "m1",
        data: { label: "Unit", materialPath: path, materialItemType: "file" },
        position: { x: 0, y: 0 },
      },
    ],
    edges: [],
  };
}

function createStore(params: {
  lessonTree: MaterialEntry[];
  mindmapTree: MaterialEntry[];
  refreshVault?: () => Promise<void>;
}) {
  const refreshVault = params.refreshVault ?? vi.fn(async () => {});
  const store = create<
    VaultSlice &
      Pick<
        AppState,
        | "vaultPath"
        | "activeFilePath"
        | "recents"
        | "lessonTree"
        | "mindmapTree"
        | "refreshVault"
      >
  >()((set, get, api) => ({
    ...createVaultSlice(set as never, get as never, api as never),
    vaultPath: "/vault",
    activeFilePath: null,
    recents: [],
    lessonTree: params.lessonTree,
    mindmapTree: params.mindmapTree,
    refreshVault,
  }));
  return { store, refreshVault };
}

beforeEach(() => {
  mocks.files.clear();
  vi.clearAllMocks();
  vi.mocked(ask).mockResolvedValue(true);
});

describe("material rename reference warnings", () => {
  it("warns with nested lesson and mindmap counts, then renames without rewriting JSON", async () => {
    mocks.files.set("/vault/Materials/Folder/Unit.pdf", "pdf-bytes");
    const primaryLesson = JSON.stringify(
      lessonWithMaterial("Folder/Unit.pdf"),
    );
    const unrelatedLesson = JSON.stringify(lessonWithMaterial("Other/Unit.pdf"));
    const archivedLesson = JSON.stringify(lessonWithMaterial("Folder/Unit.pdf"));
    const mindmap = JSON.stringify(mindmapWithMaterial("Folder/Unit.pdf"));
    mocks.files.set("/vault/Lesson Plans/Ref.json", primaryLesson);
    mocks.files.set("/vault/Lesson Plans/Other.json", unrelatedLesson);
    mocks.files.set("/vault/Lesson Plans/Archive/Archived.json", archivedLesson);
    mocks.files.set("/vault/Mindmaps/Map.json", mindmap);

    const { store, refreshVault } = createStore({
      lessonTree: [
        fileEntry("Ref.json"),
        fileEntry("Other.json"),
        folderEntry("Archive", [fileEntry("Archived.json", "Archive/Archived.json")]),
      ],
      mindmapTree: [fileEntry("Map.json")],
    });

    await store.getState().renameMaterialEntry("Folder/Unit.pdf", "Renamed.pdf");
    await waitForDocumentWrites();

    expect(flushOpenDocuments).toHaveBeenCalledOnce();
    expect(ask).toHaveBeenCalledOnce();
    const [message, options] = vi.mocked(ask).mock.calls[0];
    expect(message).toContain("3 material link(s)");
    expect(message).toContain("2 lesson plan(s)");
    expect(message).toContain("1 mindmap(s)");
    expect(message).toContain("Folder/Unit.pdf");
    expect(options).toMatchObject({
      title: "Material is referenced",
      kind: "warning",
      okLabel: "Rename",
      cancelLabel: "Cancel",
    });

    expect(mocks.files.has("/vault/Materials/Folder/Unit.pdf")).toBe(false);
    expect(mocks.files.get("/vault/Materials/Folder/Renamed.pdf")).toBe("pdf-bytes");
    expect(mocks.files.get("/vault/Lesson Plans/Ref.json")).toBe(primaryLesson);
    expect(mocks.files.get("/vault/Lesson Plans/Archive/Archived.json")).toBe(archivedLesson);
    expect(refreshVault).toHaveBeenCalledOnce();
  });

  it("allows cancelling a nested folder rename when links reference descendants", async () => {
    mocks.files.set("/vault/Materials/Folder/Sub/Deep.pdf", "pdf-bytes");
    mocks.files.set(
      "/vault/Lesson Plans/Ref.json",
      JSON.stringify(lessonWithMaterial("Folder/Sub/Deep.pdf")),
    );
    vi.mocked(ask).mockResolvedValue(false);

    const { store, refreshVault } = createStore({
      lessonTree: [fileEntry("Ref.json")],
      mindmapTree: [],
    });

    await store.getState().renameMaterialEntry("Folder", "RenamedFolder");
    await waitForDocumentWrites();

    expect(ask).toHaveBeenCalledOnce();
    expect(vi.mocked(ask).mock.calls[0][0]).toContain("1 material link(s)");
    expect(vi.mocked(ask).mock.calls[0][0]).toContain("Folder");
    expect(mocks.files.has("/vault/Materials/Folder/Sub/Deep.pdf")).toBe(true);
    expect(mocks.files.has("/vault/Materials/RenamedFolder/Sub/Deep.pdf")).toBe(false);
    expect(refreshVault).not.toHaveBeenCalled();
  });

  it("does not warn for a same-named material elsewhere", async () => {
    mocks.files.set("/vault/Materials/Other/Unit.pdf", "other-bytes");
    mocks.files.set(
      "/vault/Lesson Plans/Ref.json",
      JSON.stringify(lessonWithMaterial("Folder/Unit.pdf")),
    );

    const { store, refreshVault } = createStore({
      lessonTree: [fileEntry("Ref.json")],
      mindmapTree: [],
    });

    await store.getState().renameMaterialEntry("Other/Unit.pdf", "Renamed.pdf");
    await waitForDocumentWrites();

    expect(ask).not.toHaveBeenCalled();
    expect(mocks.files.has("/vault/Materials/Other/Unit.pdf")).toBe(false);
    expect(mocks.files.get("/vault/Materials/Other/Renamed.pdf")).toBe("other-bytes");
    expect(refreshVault).toHaveBeenCalledOnce();
  });

  it("warns before moving a referenced material through the generic move action", async () => {
    mocks.files.set("/vault/Materials/Folder/Unit.pdf", "pdf-bytes");
    mocks.files.set(
      "/vault/Lesson Plans/Ref.json",
      JSON.stringify(lessonWithMaterial("Folder/Unit.pdf")),
    );

    const { store, refreshVault } = createStore({
      lessonTree: [fileEntry("Ref.json")],
      mindmapTree: [],
    });

    await store.getState().moveVaultPath("Materials", "Folder/Unit.pdf", "Destination");
    await waitForDocumentWrites();

    expect(ask).toHaveBeenCalledOnce();
    expect(vi.mocked(ask).mock.calls[0][0]).toContain("Folder/Unit.pdf");
    expect(mocks.files.get("/vault/Materials/Destination/Unit.pdf")).toBe("pdf-bytes");
    expect(refreshVault).toHaveBeenCalledOnce();
  });
});
