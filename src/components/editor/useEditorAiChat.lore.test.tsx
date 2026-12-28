// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditorAiChat } from "./useEditorAiChat";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(),
  listener: null as null | ((event: { payload: Record<string, unknown> }) => void),
  loreSearchCalls: [] as Array<Record<string, unknown>>,
  localSearchCalls: [] as Array<Record<string, unknown>>,
  chatCalls: [] as Array<{ messages: Array<{ role: string; content: string }> }>,
  language: "en" as "en" | "de",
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
        translate(mocks.language, key, params),
      language: mocks.language,
      isGerman: mocks.language === "de",
      isEnglish: mocks.language === "en",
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

function makeParams(): Parameters<typeof useEditorAiChat>[0] {
  return {
    editor: {
      getJSON: () => ({
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text: "Stunde zu 1923" }] }],
      }),
      isDestroyed: false,
    } as unknown as Parameters<typeof useEditorAiChat>[0]["editor"],
    vaultPath: "/vault",
    activeFilePath: "/vault/Lesson Plans/1923.json",
    activeFileContent: null,
    chatOpen: true,
    draftDialogOpen: false,
    aiEnabled: true,
    aiV3ChatModelId: "chat-model",
    aiV3RewriteModelId: null,
    aiV3ContextSize: 8192,
    aiPersistChats: false,
    aiChatHistoryLimit: 10,
    aiTemperature: 0.7,
    aiSystemPrompt: "System",
    aiThinkingEnabled: false,
    aiTranslateTargetLanguage: "German",
    aiRagRerankEnabled: true,
    loreBridgeEnabled: true,
    loreBridgeVaultDir: "/lore-vault",
    loreBridgeBinaryPath: "/usr/local/bin/lore",
    loreBridgeHybrid: true,
    loreBridgeIncludeSolutions: true,
    activeChatSource: "lore",
    activeChatDb: null,
    activeChatGrade: null,
    activeChatTopic: null,
    activeChatFile: null,
    activeLoreBook: "entdecken-9-10",
    activeLoreSubject: "Geschichte",
    activeLoreKind: "exercise",
    topic: "Krisenjahr 1923",
    className: "9a",
    period: "2",
    room: "204",
    subject: "Geschichte",
    plannedForInput: "",
    setAiStatusMessage: () => {},
    setSubjectDatabases: () => {},
    setActiveChatSource: () => {},
    setActiveChatDb: () => {},
    setActiveChatGrade: () => {},
    setActiveChatTopic: () => {},
    setActiveChatFile: () => {},
    setActiveLoreBook: () => {},
    setActiveLoreSubject: () => {},
    setActiveLoreKind: () => {},
    setChatContextBudget: () => {},
    logDebug: () => {},
  };
}

describe("useEditorAiChat live Lore bridge", () => {
  beforeEach(() => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    mocks.loreSearchCalls = [];
    mocks.localSearchCalls = [];
    mocks.chatCalls = [];
    mocks.listener = null;
    mocks.language = "en";
    mocks.listen.mockResolvedValue(() => {});
    mocks.invoke.mockImplementation(async (command: string, args: Record<string, unknown> = {}) => {
      if (command === "ai_effective_model") {
        return { id: "chat-model", name: "Chat", numCtx: 8192, supportsThinking: false };
      }
      if (command === "ai_count_tokens") {
        const texts = (args.texts as string[]) ?? [];
        return texts.map((text) => Math.max(1, Math.ceil(text.length / 4)));
      }
      if (command === "lore_bridge_status") {
        return {
          available: true,
          binaryPath: "/usr/local/bin/lore",
          version: "lore 0.1.0",
          vaultValid: true,
          vaultPath: "/lore-vault",
          bookCount: 2,
          error: null,
        };
      }
      if (command === "lore_bridge_list_books") {
        return [
          {
            slug: "entdecken-9-10",
            title: "Entdecken und Verstehen 9–10",
            subject: "Geschichte",
            grades: ["9", "10"],
            pageCount: 260,
            unitCount: 412,
            materialType: "textbook",
          },
        ];
      }
      if (command === "lore_bridge_search") {
        mocks.loreSearchCalls.push(args);
        return {
          query: String(args.query ?? ""),
          mode: "lexical",
          count: 1,
          citationRule: null,
          results: [
            {
              chunkId: "u-42",
              bookSlug: "entdecken-9-10",
              bookTitle: "Entdecken und Verstehen 9–10",
              chapter: "Weimarer Republik",
              section: "Krisenjahr 1923",
              pages: "42",
              spreadPages: "42-43",
              printedPages: "40",
              kind: "exercise",
              exerciseLabel: "2",
              text: "Analysiere die Folgen der Hyperinflation.",
              score: 0.91,
              denseScore: null,
              verbatim: false,
              hasMedia: true,
              mediaSummary: "1 figure",
              linkedSolution: {
                chunkId: "sol-2",
                pages: "210",
                printedPages: "208",
                text: "Entwertung der Ersparnisse und Stärkung radikaler Parteien.",
                verbatim: true,
              },
            },
          ],
        };
      }
      if (command === "subject_db_query") {
        mocks.localSearchCalls.push(args);
        return [];
      }
      if (command === "ai_chat") {
        mocks.chatCalls.push({
          messages: args.messages as Array<{ role: string; content: string }>,
        });
        queueMicrotask(() => {
          mocks.listener?.({ payload: { kind: "chunk", text: "Answer [Entdecken und Verstehen 9–10, p.40]" } });
          mocks.listener?.({ payload: { kind: "done" } });
        });
        return null;
      }
      return null;
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.clearAllMocks();
  });

  it("queries lore_bridge_search instead of SQLite when activeChatSource is lore", async () => {
    const params = makeParams();

    await act(async () => {
      root.render(<Harness params={params} />);
    });

    expect(api?.loreBooks).toHaveLength(1);
    expect(api?.loreStatus?.vaultValid).toBe(true);

    await act(async () => {
      await api?.handleSubmitChat("Was sind Aufgaben zur Hyperinflation?");
    });

    expect(mocks.localSearchCalls).toHaveLength(0);
    expect(mocks.loreSearchCalls).toHaveLength(1);
    expect(mocks.loreSearchCalls[0]).toMatchObject({
      loreBin: "/usr/local/bin/lore",
      vaultDir: "/lore-vault",
      book: "entdecken-9-10",
      subject: "Geschichte",
      kind: "exercise",
      hybrid: true,
      rerank: true,
      includeSolutions: true,
    });

    const msgs = mocks.chatCalls[0].messages;
    const userTurn = msgs[msgs.length - 1]?.content ?? "";
    expect(userTurn).toContain("AI-rescued");
    expect(userTurn).toContain("[Media: 1 figure]");
    expect(userTurn).toContain("[Linked Solution · p.208]");
    expect(userTurn).toContain('printed_page="40"');
  });

  it("uses German S. page citations in lore excerpts when UI language is German", async () => {
    mocks.language = "de";
    const params = makeParams();

    await act(async () => {
      root.render(<Harness params={params} />);
    });

    await act(async () => {
      await api?.handleSubmitChat("Was sind Aufgaben zur Hyperinflation?");
    });

    const msgs = mocks.chatCalls[0].messages;
    const userTurn = msgs[msgs.length - 1]?.content ?? "";
    expect(userTurn).toContain("[Verknüpfte Lösung · S.208]");
    expect(userTurn).toContain("[Medien: 1 figure]");
    expect(userTurn).toContain(", S.40");
    expect(userTurn).toContain("Aufg. 2 · Aufgabe · KI-gerettet");
    expect(userTurn).not.toContain(", p.40");
    expect(userTurn).not.toContain("· p.208");
    expect(userTurn).not.toContain("Linked Solution");
    expect(userTurn).not.toContain("AI-rescued");
  });
});
