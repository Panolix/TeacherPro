// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DraftGeneratorDialog } from "./DraftGeneratorDialog";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  ask: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  ask: mocks.ask,
  message: vi.fn(),
  open: vi.fn(),
}));
vi.mock("../../store", () => ({
  useAppStore: (selector: (state: { aiRagRerankEnabled: boolean }) => unknown) =>
    selector({ aiRagRerankEnabled: false }),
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

const draftResult = {
  title: "Draft title",
  objectives: ["Objective one"],
  phases: [
    {
      time: "5 min",
      phase: "Introduction",
      teachingArrangement: "Teacher explains",
      socialForm: "Plenum",
      media: "Board",
    },
  ],
};

function renderDialog() {
  const onClose = vi.fn();
  act(() => {
    root.render(
      <DraftGeneratorDialog
        open
        onClose={onClose}
        editor={null}
        defaultTopic="Rome"
        defaultGrade="Grade 7"
        aiEnabled
        vaultPath="/vault"
        activeDb="History"
        activeGrade="9a"
        activeTopic="Rome"
        activeFile="notes.pdf"
        subjectDatabases={[]}
        methodBankItems={[]}
        modelId="model-1"
        numCtx={16384}
      />,
    );
  });
  return { onClose };
}

async function clickGenerate() {
  const button = Array.from(document.body.querySelectorAll("button")).find((item) =>
    item.textContent?.includes("Generate draft"),
  );
  if (!button) throw new Error("Generate button not found");
  await act(async () => {
    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function invokeCalls(command: string) {
  return mocks.invoke.mock.calls.filter(([called]) => called === command);
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  mocks.invoke.mockReset();
  mocks.ask.mockReset();
  mocks.invoke.mockImplementation(async (command: string) => {
    if (command === "ai_structured") return draftResult;
    if (command === "subject_db_query") return [];
    if (command === "ai_chat_cancel") return undefined;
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

describe("DraftGeneratorDialog knowledge retrieval failures", () => {
  it("reports the failed scope and retries when the user chooses retry", async () => {
    let queryAttempts = 0;
    mocks.invoke.mockImplementation(async (command: string) => {
      if (command === "subject_db_query") {
        queryAttempts += 1;
        if (queryAttempts === 1) throw new Error("engine offline");
        return [
          {
            text: "Retrieved passage about Rome",
            source: "History.pdf",
            page: 2,
          },
        ];
      }
      if (command === "ai_structured") return draftResult;
      return undefined;
    });
    mocks.ask.mockResolvedValue(true);
    renderDialog();

    await clickGenerate();

    expect(invokeCalls("subject_db_query")).toHaveLength(2);
    expect(mocks.ask).toHaveBeenCalledTimes(1);
    const [message, options] = mocks.ask.mock.calls[0] as [
      string,
      Record<string, string>,
    ];
    expect(message).toContain("History > 9a > Rome > notes.pdf");
    expect(message).toContain("engine offline");
    expect(options.okLabel).toBe("Retry search");
    expect(options.cancelLabel).toBe("Continue without sources");

    expect(invokeCalls("ai_structured")).toHaveLength(1);
    const structuredArgs = invokeCalls("ai_structured")[0]?.[1] as {
      messages: Array<{ role: string; content: string }>;
    };
    expect(structuredArgs.messages[1]?.content).toContain(
      "Retrieved passage about Rome",
    );
    expect(document.body.textContent).toContain("Draft title");
  });

  it("continues without knowledge sources when the user declines retry", async () => {
    mocks.invoke.mockImplementation(async (command: string) => {
      if (command === "subject_db_query") throw new Error("index missing");
      if (command === "ai_structured") return draftResult;
      return undefined;
    });
    mocks.ask.mockResolvedValue(false);
    renderDialog();

    await clickGenerate();

    expect(invokeCalls("subject_db_query")).toHaveLength(1);
    expect(mocks.ask).toHaveBeenCalledTimes(1);
    expect(invokeCalls("ai_structured")).toHaveLength(1);
    const structuredArgs = invokeCalls("ai_structured")[0]?.[1] as {
      messages: Array<{ role: string; content: string }>;
    };
    expect(structuredArgs.messages[1]?.content).toContain("Rome");
    expect(structuredArgs.messages[1]?.content).not.toContain(
      "Knowledge-base material from the teacher's database",
    );
    expect(document.body.textContent).toContain("Draft title");
  });
});
