// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JSONContent } from "@tiptap/react";
import { useAppStore, type LessonData, type LessonMetadata } from "../store";

const editorMock = vi.hoisted(() => {
  const state: {
    doc: JSONContent | null;
    updateHandler: null | (() => void);
    setContentCalls: JSONContent[];
  } = {
    doc: null,
    updateHandler: null,
    setContentCalls: [],
  };
  const canMethods = {
    addRowBefore: () => false,
    addRowAfter: () => false,
    addColumnBefore: () => false,
    addColumnAfter: () => false,
    deleteRow: () => false,
    deleteColumn: () => false,
    deleteTable: () => false,
    mergeCells: () => false,
    splitCell: () => false,
    toggleHeaderRow: () => false,
    toggleHeaderColumn: () => false,
    undo: () => false,
    redo: () => false,
  };
  const editor = {
    getJSON: () => state.doc,
    commands: {
      setContent: (content: JSONContent) => {
        state.setContentCalls.push(content);
        state.doc = content;
        return true;
      },
    },
    on: (event: string, handler: () => void) => {
      if (event === "update") state.updateHandler = handler;
    },
    off: (event: string, handler: () => void) => {
      if (event === "update" && state.updateHandler === handler) {
        state.updateHandler = null;
      }
    },
    isDestroyed: false,
    can: () => canMethods,
    isActive: () => false,
    getHTML: () => "",
    chain: () => ({
      focus: () => ({
        insertContent: () => ({ run: () => true }),
      }),
    }),
  };
  return { state, editor };
});

vi.mock("@tiptap/react", () => ({
  useEditor: () => editorMock.editor,
  EditorContent: () => null,
}));

vi.mock("./extensions/MaterialLink", () => ({ MaterialLink: {} }));
vi.mock("./editor/MenuBar", () => ({ MenuBar: () => null }));
vi.mock("./editor/EditorContextMenu", () => ({ EditorContextMenu: () => null }));
vi.mock("./editor/LessonPdfPreviewModal", () => ({ LessonPdfPreviewModal: () => null }));
vi.mock("./editor/MethodBankPanel", () => ({ MethodBankPanel: () => null }));
vi.mock("./editor/NotesPanel", () => ({
  NotesPanel: ({ notes, onChange }: { notes: string; onChange: (value: string) => void }) => (
    <textarea aria-label="notes" value={notes} onChange={(e) => onChange(e.target.value)} />
  ),
}));
vi.mock("./editor/AiChatPanel", () => ({ AiChatPanel: () => null }));
vi.mock("./editor/DraftGeneratorDialog", () => ({ DraftGeneratorDialog: () => null }));
vi.mock("./editor/CustomTableDialog", () => ({ CustomTableDialog: () => null }));
vi.mock("./editor/SlashMethodMenu", () => ({ SlashMethodMenu: () => null }));

vi.mock("./editor/useLessonPdf", () => ({
  useLessonPdf: () => ({
    isPdfBusy: false,
    pdfPreviewUrl: null,
    closePdfPreview: vi.fn(),
    previewPdf: vi.fn(),
    printPdf: vi.fn(),
    exportPdf: vi.fn(),
  }),
}));

vi.mock("./editor/useEditorAiChat", () => ({
  useEditorAiChat: () => ({
    isAiBusy: false,
    modelSupportsThinking: false,
    expandedThinking: new Set<string>(),
    setExpandedThinking: vi.fn(),
    chatInput: "",
    setChatInput: vi.fn(),
    isChatBusy: false,
    chatMessages: [],
    setChatMessages: vi.fn(),
    stopAiStreaming: vi.fn(async () => {}),
    effectiveChatModelName: null,
    selectDb: vi.fn(),
    runAiSelectionAction: vi.fn(async () => {}),
    handleSubmitChat: vi.fn(async () => {}),
  }),
}));

vi.mock("./editor/useEditorMethodAndDrop", () => ({
  useEditorMethodAndDrop: () => ({
    methodBankItems: [],
    methodBankLoading: false,
    methodBankError: null,
    slashMenu: null,
    setSlashMenu: vi.fn(),
    slashSuggestions: [],
    insertMethodFromSlash: vi.fn(),
    handleInsertMethod: vi.fn(),
    handleEditorDragOver: vi.fn(),
    handleEditorDrop: vi.fn(),
  }),
}));

import { Editor } from "./Editor";

const lesson: LessonData = {
  version: 1,
  id: "lesson-a",
  notes: "saved notes",
  metadata: {
    createdAt: "2026-01-01T12:00:00.000Z",
    plannedFor: "2026-01-05T12:00:00.000Z",
    subject: "English",
    className: "9a",
    period: "2",
    room: "204",
    topic: "Saved topic",
  },
  content: {
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "Original body" }] },
    ],
  },
};

interface PendingSave {
  content: JSONContent;
  updatedMetadata: Partial<LessonMetadata>;
  updatedNotes: string | undefined;
  resolve: (ok: boolean) => void;
}

let root: Root;
let container: HTMLDivElement;
let pendingSaves: PendingSave[];
let persistedLesson: LessonData | null;

function cloneLesson(data: LessonData): LessonData {
  return JSON.parse(JSON.stringify(data)) as LessonData;
}

function completeSave(
  index: number,
  options: { echoStore?: boolean; ok?: boolean } = {},
) {
  const pending = pendingSaves[index];
  const ok = options.ok ?? true;
  if (ok && options.echoStore !== false) {
    const live = useAppStore.getState().activeFileContent;
    if (live) {
      const saved: LessonData = {
        ...live,
        metadata: { ...live.metadata, ...pending.updatedMetadata },
        notes:
          typeof pending.updatedNotes === "string"
            ? pending.updatedNotes
            : (live.notes ?? ""),
        content: pending.content,
      };
      persistedLesson = saved;
      useAppStore.setState({ activeFileContent: saved });
    }
  }
  pending.resolve(ok);
}

function setFieldValue(
  element: HTMLInputElement | HTMLTextAreaElement,
  value: string,
) {
  const prototype =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
  setter?.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
}

function bodyWithText(text: string): JSONContent {
  return {
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text }] },
    ],
  };
}

function typeBody(text: string) {
  const doc = bodyWithText(text);
  act(() => {
    editorMock.state.doc = doc;
    editorMock.state.updateHandler?.();
  });
}

function topicInput(): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>("#lesson-topic-input");
  if (!input) throw new Error("Missing topic input");
  return input;
}

function notesInput(): HTMLTextAreaElement {
  const textarea = container.querySelector<HTMLTextAreaElement>("textarea");
  if (!textarea) throw new Error("Missing notes textarea");
  return textarea;
}

function plannedForInput(): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>(
    'input[placeholder="DD/MM/YYYY"], input[placeholder="TT.MM.JJJJ"]',
  );
  if (!input) {
    const candidates = Array.from(container.querySelectorAll<HTMLInputElement>("input"))
      .filter((candidate) => /\d{2}[./]\d{2}[./]\d{4}/.test(candidate.value));
    if (candidates[0]) return candidates[0];
    throw new Error("Missing planned date input");
  }
  return input;
}

async function advanceAutosave(ms = 1800) {
  await act(async () => {
    vi.advanceTimersByTime(ms);
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  localStorage.clear();
  pendingSaves = [];
  persistedLesson = null;
  editorMock.state.doc = cloneLesson(lesson).content;
  editorMock.state.updateHandler = null;
  editorMock.state.setContentCalls = [];

  const saveActiveLesson = vi.fn(
    (
      content: JSONContent,
      updatedMetadata?: Partial<LessonMetadata>,
      updatedNotes?: string,
    ) =>
      new Promise<boolean>((resolve) => {
        pendingSaves.push({
          content,
          updatedMetadata: updatedMetadata ?? {},
          updatedNotes,
          resolve,
        });
      }),
  );
  const saveLessonAtPath = vi.fn(async (_path: string, data: LessonData) => {
    persistedLesson = data;
    return true;
  });

  const initial = useAppStore.getInitialState();
  useAppStore.setState(
    {
      ...initial,
      vaultPath: "/vault",
      activeFilePath: "/vault/Lesson Plans/A.json",
      activeFileContent: cloneLesson(lesson),
      subjects: [],
      aiEnabled: false,
      language: "en",
      saveActiveLesson,
      saveLessonAtPath,
    },
    true,
  );

  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function mountEditor() {
  await act(async () => {
    root.render(<Editor />);
  });
}

describe("Editor document synchronization", () => {
  it("keeps notes typed while an earlier save is pending and persists them", async () => {
    await mountEditor();

    typeBody("Body edit one");
    await advanceAutosave();
    expect(pendingSaves).toHaveLength(1);

    const notes = notesInput();
    expect(notes.value).toBe("saved notes");
    act(() => {
      setFieldValue(notes, "typed while saving");
    });
    expect(notesInput().value).toBe("typed while saving");

    // The earlier save finishes with the old notes and echoes its snapshot
    // back into the store. The newer local notes must survive that echo.
    await act(async () => {
      completeSave(0);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(notesInput().value).toBe("typed while saving");
    expect(useAppStore.getState().documentSaveState).toBe("dirty");

    // The revision mismatch schedules a follow-up save.
    await advanceAutosave(600);
    expect(pendingSaves).toHaveLength(2);
    expect(pendingSaves[1].updatedNotes).toBe("typed while saving");
    expect(pendingSaves[1].content).toEqual(bodyWithText("Body edit one"));

    await act(async () => {
      completeSave(1);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(persistedLesson?.notes).toBe("typed while saving");
    expect(persistedLesson?.content).toEqual(bodyWithText("Body edit one"));
  });

  it("keeps repeated topic edits during a slow write and persists the latest", async () => {
    await mountEditor();

    const topic = topicInput();
    act(() => {
      setFieldValue(topic, "First topic");
    });
    await advanceAutosave();
    expect(pendingSaves).toHaveLength(1);
    expect(pendingSaves[0].updatedMetadata.topic).toBe("First topic");

    act(() => {
      setFieldValue(topicInput(), "Second topic");
    });
    act(() => {
      setFieldValue(topicInput(), "Final topic");
    });
    expect(topicInput().value).toBe("Final topic");

    await act(async () => {
      completeSave(0);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(topicInput().value).toBe("Final topic");
    expect(useAppStore.getState().documentSaveState).toBe("dirty");

    await advanceAutosave(600);
    expect(pendingSaves).toHaveLength(2);
    expect(pendingSaves[1].updatedMetadata.topic).toBe("Final topic");
    await act(async () => {
      completeSave(1);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(persistedLesson?.metadata.topic).toBe("Final topic");
  });

  it("keeps a pending body edit when the language changes before autosave", async () => {
    await mountEditor();
    expect(plannedForInput().value).toBe("05/01/2026");

    typeBody("Pending body edit");
    act(() => {
      useAppStore.setState({ language: "de" });
    });

    expect(editorMock.state.doc).toEqual(bodyWithText("Pending body edit"));
    expect(editorMock.state.setContentCalls).toHaveLength(0);
    expect(plannedForInput().value).toBe("05.01.2026");

    await advanceAutosave();
    expect(pendingSaves).toHaveLength(1);
    expect(pendingSaves[0].content).toEqual(bodyWithText("Pending body edit"));
    await act(async () => {
      completeSave(0);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(persistedLesson?.content).toEqual(bodyWithText("Pending body edit"));
  });

  it("keeps metadata-only edits across language switches and persists them", async () => {
    await mountEditor();

    act(() => {
      setFieldValue(topicInput(), "Unsaved topic");
    });
    act(() => {
      setFieldValue(notesInput(), "Unsaved notes");
    });
    act(() => {
      useAppStore.setState({ language: "de" });
    });

    expect(topicInput().value).toBe("Unsaved topic");
    expect(notesInput().value).toBe("Unsaved notes");
    expect(plannedForInput().value).toBe("05.01.2026");
    expect(editorMock.state.doc).toEqual(lesson.content);
    expect(editorMock.state.setContentCalls).toHaveLength(0);

    await advanceAutosave();
    expect(pendingSaves).toHaveLength(1);
    expect(pendingSaves[0].updatedMetadata.topic).toBe("Unsaved topic");
    expect(pendingSaves[0].updatedNotes).toBe("Unsaved notes");
    await act(async () => {
      completeSave(0);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(persistedLesson?.metadata.topic).toBe("Unsaved topic");
    expect(persistedLesson?.notes).toBe("Unsaved notes");
  });
});
