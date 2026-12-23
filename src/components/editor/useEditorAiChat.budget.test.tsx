// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { estimateTokens } from "./aiChatHelpers";
import { useEditorAiChat } from "./useEditorAiChat";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(),
  listener: null as null | ((event: { payload: Record<string, unknown> }) => void),
  tokenCounter: null as null | ((texts: string[]) => number[]),
  modelNumCtx: 4096,
  chatCalls: [] as Array<{ messages: Array<{ role: string; content: string }> }>,
  countCalls: [] as string[][],
  excerpts: [] as string[],
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: (name: string, handler: (event: { payload: Record<string, unknown> }) => void) => {
    mocks.listener = handler;
    return mocks.listen(name, handler);
  },
}));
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

let root: Root;
let container: HTMLDivElement;
let api: ReturnType<typeof useEditorAiChat> | null = null;

function Harness({ params }: { params: Parameters<typeof useEditorAiChat>[0] }) {
  api = useEditorAiChat(params);
  return null;
}

function makeParams(
  editorText: string,
  overrides: Partial<Parameters<typeof useEditorAiChat>[0]> = {},
): Parameters<typeof useEditorAiChat>[0] {
  return {
    editor: {
      getJSON: () => ({
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: editorText }] },
        ],
      }),
      isDestroyed: false,
    } as unknown as Parameters<typeof useEditorAiChat>[0]["editor"],
    vaultPath: "/vault",
    activeFilePath: "/vault/Lesson Plans/A.json",
    activeFileContent: null,
    chatOpen: false,
    draftDialogOpen: false,
    aiEnabled: true,
    aiV3ChatModelId: "chat-model",
    aiV3RewriteModelId: "rewrite-model",
    aiV3ContextSize: 16384,
    aiPersistChats: false,
    aiChatHistoryLimit: 10,
    aiTemperature: 0.7,
    aiSystemPrompt: "System instructions",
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
    setAiStatusMessage: vi.fn(),
    setSubjectDatabases: vi.fn(),
    setActiveChatDb: vi.fn(),
    setActiveChatGrade: vi.fn(),
    setActiveChatTopic: vi.fn(),
    setActiveChatFile: vi.fn(),
    setChatContextBudget: vi.fn(),
    logDebug: vi.fn(),
    ...overrides,
  };
}

async function renderHook(params: Parameters<typeof useEditorAiChat>[0]) {
  api = null;
  await act(async () => {
    root.render(<Harness params={params} />);
  });
  return api!;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.invoke.mockReset();
  mocks.listen.mockReset();
  mocks.listener = null;
  mocks.tokenCounter = null;
  mocks.modelNumCtx = 4096;
  mocks.chatCalls = [];
  mocks.countCalls = [];
  mocks.excerpts = [];

  mocks.listen.mockResolvedValue(() => {});
  mocks.invoke.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
    if (command === "ai_effective_model") {
      return {
        id: "test-model",
        name: "Test Model",
        numCtx: mocks.modelNumCtx,
        supportsThinking: false,
      };
    }
    if (command === "ai_count_tokens") {
      const texts = (args?.texts as string[]) ?? [];
      mocks.countCalls.push(texts);
      if (mocks.tokenCounter) return mocks.tokenCounter(texts);
      return texts.map((text) => estimateTokens(text));
    }
    if (command === "ai_chat") {
      mocks.chatCalls.push(args as { messages: Array<{ role: string; content: string }> });
      queueMicrotask(() => {
        mocks.listener?.({ payload: { kind: "chunk", text: "Answer" } });
        mocks.listener?.({ payload: { kind: "done" } });
      });
      return undefined;
    }
    if (command === "subject_db_list") return [];
    if (command === "subject_db_query") return mocks.excerpts.map((text, index) => ({
      source: "Übung.pdf", page: index + 1, subject: "History", grade: "9", topic: "Rome", text,
    }));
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
  container.remove();
  vi.unstubAllGlobals();
});

describe("AI chat context budgeting", () => {
  it("sends the current question to the tokenizer only once without retrieval", async () => {
    const setBudget = vi.fn();
    const params = makeParams("Lesson body for context", {
      setChatContextBudget: setBudget,
    });
    const hook = await renderHook(params);

    await act(async () => {
      await hook.handleSubmitChat("Current teacher question");
    });

    expect(mocks.countCalls).toHaveLength(1);
    const tokenizedTexts = mocks.countCalls[0];
    expect(new Set(tokenizedTexts).size).toBe(tokenizedTexts.length);
    expect(
      tokenizedTexts.filter((text) => text === "Current teacher question"),
    ).toHaveLength(1);
    expect(tokenizedTexts).toContain("System instructions");
    expect(mocks.chatCalls).toHaveLength(1);
    const messages = mocks.chatCalls[0].messages;
    expect(messages[0]).toEqual({ role: "system", content: "System instructions" });
    expect(messages[messages.length - 1]).toEqual({
      role: "user",
      content: "Current teacher question",
    });

    const finalBudget = setBudget.mock.calls[setBudget.mock.calls.length - 1]?.[0];
    expect(finalBudget).toMatchObject({ totalTokens: 4096 });
    expect(finalBudget.freeTokens).toBeGreaterThanOrEqual(0);
    expect(
      finalBudget.usedByLesson +
        finalBudget.usedByHistory +
        finalBudget.usedByRag +
        finalBudget.usedBySystem +
        finalBudget.usedByUser,
    ).toBeLessThanOrEqual(4096 - 256);
  });

  it("drops oldest optional history when exact token counts overflow the context", async () => {
    const setBudget = vi.fn();
    const params = makeParams("Lesson body for context", {
      setChatContextBudget: setBudget,
    });
    const hook = await renderHook(params);
    await act(async () => {
      hook.setChatMessages([
        { id: "old-1", role: "assistant", text: "OLD_HISTORY_ONE", timestamp: 1 },
        { id: "old-2", role: "user", text: "OLD_HISTORY_TWO", timestamp: 2 },
      ]);
    });

    mocks.tokenCounter = (texts) =>
      texts.map((text) =>
        text.includes("OLD_HISTORY") ? 5000 : estimateTokens(text),
      );

    await act(async () => {
      await hook.handleSubmitChat("Current teacher question");
    });

    expect(mocks.countCalls).toHaveLength(1);
    const messages = mocks.chatCalls[0].messages;
    const contents = messages.map((message) => message.content);
    expect(contents).toContain("System instructions");
    expect(contents).toContain("Current teacher question");
    expect(contents.some((text) => text.includes("OLD_HISTORY"))).toBe(false);
    expect(messages[messages.length - 1]).toEqual({
      role: "user",
      content: "Current teacher question",
    });
    const finalBudget = setBudget.mock.calls[setBudget.mock.calls.length - 1]?.[0];
    expect(finalBudget.usedByHistory).toBe(0);
    expect(finalBudget.freeTokens).toBeGreaterThanOrEqual(0);
  });

  it.each([
    { excerpts: ["x".repeat(1000), "Kurze Übung"], expected: "found" },
    { excerpts: ["x".repeat(1000)], expected: "insufficient_context" },
    { excerpts: [], expected: "no_matches" },
  ])("distinguishes $expected in a small positive retrieval budget", async ({ excerpts, expected }) => {
    mocks.excerpts = excerpts;
    const params = makeParams("x".repeat(5000), {
      aiSystemPrompt: "s".repeat(5700), activeChatDb: "History",
    });
    const hook = await renderHook(params);
    await act(async () => { await hook.handleSubmitChat("Question"); });
    const messages = mocks.chatCalls[0].messages;
    const prompt = messages[messages.length - 1].content;
    expect(prompt).toContain(`status="${expected}"`);
    expect(prompt).not.toContain("x".repeat(1000));
    if (expected === "found") expect(prompt).toContain("Kurze Übung");
    if (expected === "insufficient_context") expect(params.setAiStatusMessage).toHaveBeenLastCalledWith(expect.stringContaining("No space"));
  });

  it("skips knowledge-base retrieval when the calculated budget allows no chunks", async () => {
    const setStatus = vi.fn();
    const params = makeParams("x".repeat(5000), {
      aiSystemPrompt: "s".repeat(20000),
      vaultPath: "/vault",
      activeChatDb: "History",
      setAiStatusMessage: setStatus,
    });
    const hook = await renderHook(params);

    await act(async () => {
      await hook.handleSubmitChat("Question");
    });

    const commands = mocks.invoke.mock.calls.map(([command]) => command);
    expect(commands).not.toContain("subject_db_query");
    expect(commands).not.toContain("ai_chat");
    expect(
      setStatus.mock.calls.some(([message]) =>
        String(message).includes("too long"),
      ),
    ).toBe(true);
  });
});
