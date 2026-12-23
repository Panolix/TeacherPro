// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Editor, Node, type Content } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditorAiChat } from "./useEditorAiChat";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  rewriteResponse: { text: "", finishReason: "stop" as string | null },
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("../../i18n/useTranslation", async () => {
  const translations = await import("../../i18n/translations");
  const translate = translations.t;
  return {
    useTranslation: () => ({
      t: (key: string, params?: Record<string, string | number>) =>
        translate("en", key, params),
      language: "en",
      isGerman: false,
      isEnglish: true,
    }),
  };
});

const TestMaterialLink = Node.create({
  name: "materialLink",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      filePath: { default: null },
    };
  },
  renderHTML({ HTMLAttributes }) {
    return ["material-link", HTMLAttributes];
  },
  parseHTML() {
    return [{ tag: "material-link" }];
  },
});

let root: Root;
let container: HTMLDivElement;
let editor: Editor | null = null;
let api: ReturnType<typeof useEditorAiChat> | null = null;

function Harness({ params }: { params: Parameters<typeof useEditorAiChat>[0] }) {
  api = useEditorAiChat(params);
  return null;
}

function makeParams(
  editorInstance: Editor,
  statusMessage: (message: string | null) => void,
): Parameters<typeof useEditorAiChat>[0] {
  return {
    editor: editorInstance,
    vaultPath: "/vault",
    activeFilePath: "/vault/Lesson Plans/A.json",
    activeFileContent: null,
    chatOpen: false,
    draftDialogOpen: false,
    aiEnabled: true,
    aiV3ChatModelId: null,
    aiV3RewriteModelId: "rewrite-model",
    aiV3ContextSize: 16384,
    aiPersistChats: false,
    aiChatHistoryLimit: 10,
    aiTemperature: 0.7,
    aiSystemPrompt: "",
    aiThinkingEnabled: false,
    aiTranslateTargetLanguage: "English",
    aiRagRerankEnabled: false,
    activeChatDb: null,
    activeChatGrade: null,
    activeChatTopic: null,
    activeChatFile: null,
    topic: "",
    className: "",
    period: "",
    room: "",
    subject: "",
    plannedForInput: "",
    setAiStatusMessage: statusMessage,
    setSubjectDatabases: vi.fn(),
    setActiveChatDb: vi.fn(),
    setActiveChatGrade: vi.fn(),
    setActiveChatTopic: vi.fn(),
    setActiveChatFile: vi.fn(),
    setChatContextBudget: vi.fn(),
    logDebug: vi.fn(),
  };
}

async function createEditorWithContent(content: unknown) {
  editor?.destroy();
  editor = new Editor({
    element: document.createElement("div"),
    extensions: [StarterKit, TestMaterialLink],
    content: content as Content,
  });
  const statusMessage = vi.fn();
  api = null;
  await act(async () => {
    root.render(<Harness params={makeParams(editor!, statusMessage)} />);
  });
  return { editor, statusMessage };
}

function firstBlockContentRange(editorInstance: Editor) {
  const first = editorInstance.state.doc.firstChild;
  if (!first) throw new Error("Missing first block");
  return {
    from: 1,
    to: 1 + first.content.size,
    selectedText: first.textContent,
  };
}

function rewriteInvokeCalls() {
  return mocks.invoke.mock.calls.filter(([command]) => command === "ai_generate_text_v2");
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.invoke.mockReset();
  mocks.rewriteResponse = { text: "", finishReason: "stop" };
  mocks.invoke.mockImplementation(async (command: string) => {
    if (command === "ai_generate_text_v2") return mocks.rewriteResponse;
    if (command === "ai_effective_model") {
      return { id: null, name: null, numCtx: 16384, supportsThinking: false };
    }
    return undefined;
  });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  editor?.destroy();
  editor = null;
  container.remove();
  vi.unstubAllGlobals();
});

describe("AI selection rewrite safety", () => {
  it("rejects selections containing embedded material nodes without changing the document", async () => {
    const { editor: ed, statusMessage } = await createEditorWithContent({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Lies " },
            { type: "materialLink", attrs: { filePath: "Materials/Übung.pdf" } },
            { type: "text", text: " heute." },
          ],
        },
      ],
    });
    const before = JSON.stringify(ed.getJSON());
    const selection = firstBlockContentRange(ed);

    await act(async () => {
      await api!.runAiSelectionAction("rewrite", selection);
    });

    expect(rewriteInvokeCalls()).toHaveLength(0);
    expect(JSON.stringify(ed.getJSON())).toBe(before);
    expect(statusMessage).toHaveBeenCalledWith(
      expect.stringContaining("embedded material"),
    );
  });

  it("rejects selections containing hard breaks without changing the document", async () => {
    const { editor: ed, statusMessage } = await createEditorWithContent({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Zeile eins" },
            { type: "hardBreak" },
            { type: "text", text: "Zeile zwei" },
          ],
        },
      ],
    });
    const before = JSON.stringify(ed.getJSON());
    const selection = firstBlockContentRange(ed);

    await act(async () => {
      await api!.runAiSelectionAction("rewrite", selection);
    });

    expect(rewriteInvokeCalls()).toHaveLength(0);
    expect(JSON.stringify(ed.getJSON())).toBe(before);
    expect(statusMessage).toHaveBeenCalledWith(
      expect.stringContaining("embedded material"),
    );
  });

  it("preserves leading and trailing whitespace around the replaced selection", async () => {
    const { editor: ed } = await createEditorWithContent({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "  Hallo Welt  " }],
        },
      ],
    });
    mocks.rewriteResponse = { text: "Hello World", finishReason: "stop" };
    const selection = firstBlockContentRange(ed);

    await act(async () => {
      await api!.runAiSelectionAction("translate", selection, { language: "English" });
    });

    expect(ed.state.doc.firstChild?.textContent).toBe("  Hello World  ");
    expect(rewriteInvokeCalls()).toHaveLength(1);
  });

  it("keeps formatting marks when rewriting a bold selection", async () => {
    const { editor: ed } = await createEditorWithContent({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", marks: [{ type: "bold" }], text: "Fett" },
          ],
        },
      ],
    });
    mocks.rewriteResponse = { text: "Stark", finishReason: "stop" };
    const selection = firstBlockContentRange(ed);

    await act(async () => {
      await api!.runAiSelectionAction("rewrite", selection);
    });

    const paragraph = ed.getJSON().content?.[0];
    const firstNode = paragraph?.content?.[0] as
      | { text?: string; marks?: Array<{ type: string }> }
      | undefined;
    expect(firstNode?.text).toBe("Stark");
    expect(firstNode?.marks?.some((mark) => mark.type === "bold")).toBe(true);
  });

  it("rejects truncated responses before mutating the document", async () => {
    const { editor: ed, statusMessage } = await createEditorWithContent({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "Hallo Welt" }],
        },
      ],
    });
    const before = JSON.stringify(ed.getJSON());
    mocks.rewriteResponse = { text: "Truncated translation", finishReason: "length" };
    const selection = firstBlockContentRange(ed);

    await act(async () => {
      await api!.runAiSelectionAction("translate", selection, { language: "English" });
    });

    expect(JSON.stringify(ed.getJSON())).toBe(before);
    expect(statusMessage).toHaveBeenCalledWith(
      expect.stringContaining("cut off"),
    );
  });

  it("rejects reasoning-only responses before mutating the document", async () => {
    const { editor: ed, statusMessage } = await createEditorWithContent({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "Hallo Welt" }],
        },
      ],
    });
    const before = JSON.stringify(ed.getJSON());
    mocks.rewriteResponse = {
      text: "\u003cthink\u003eonly reasoning\u003c/think\u003e",
      finishReason: "stop",
    };
    const selection = firstBlockContentRange(ed);

    await act(async () => {
      await api!.runAiSelectionAction("rewrite", selection);
    });

    expect(JSON.stringify(ed.getJSON())).toBe(before);
    expect(statusMessage).toHaveBeenCalledWith(
      expect.stringContaining("empty response"),
    );
  });
});
