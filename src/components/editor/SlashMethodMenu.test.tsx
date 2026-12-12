// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MethodBankItem } from "../../utils/methodBank";
import { clampSlashMenuPosition } from "./methodDropHelpers";
import { SlashMethodMenu, type SlashMenuState } from "./SlashMethodMenu";

const sampleSuggestions: MethodBankItem[] = [
  {
    id: "m1",
    type: "method",
    title: "Think-Pair-Share",
    summary: "Short collaborative cycle",
    description: "Individual thinking then pair and plenary",
    duration: "5–10 min",
  },
  {
    id: "m2",
    type: "method",
    title: "Jigsaw",
    summary: "Expert group puzzle",
    description: "Groups specialize then recombine",
    duration: "30–45 min",
  },
  {
    id: "m3",
    type: "method",
    title: "Fishbowl",
    summary: "Structured discussion circle",
    description: "Inner active circle with outer observers",
    duration: "20 min",
  },
];

const baseMenu: SlashMenuState = {
  query: "",
  from: 4,
  to: 5,
  x: 100,
  y: 120,
  requiredType: "method",
  selectedIndex: 0,
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Element.prototype.scrollIntoView = vi.fn();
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

describe("SlashMethodMenu", () => {
  it("exposes listbox/option ARIA attributes and scrolls selected item into view", async () => {
    const onSelect = vi.fn();
    await act(async () => {
      root.render(
        <SlashMethodMenu
          slashMenu={{ ...baseMenu, selectedIndex: 2 }}
          suggestions={sampleSuggestions}
          onSelect={onSelect}
        />,
      );
    });

    const listbox = container.querySelector('[role="listbox"]');
    expect(listbox).not.toBeNull();
    const options = Array.from(container.querySelectorAll('[role="option"]'));
    expect(options).toHaveLength(3);
    expect(options[0].getAttribute("aria-selected")).toBe("false");
    expect(options[2].getAttribute("aria-selected")).toBe("true");
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });

    await act(async () => {
      options[1].dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    expect(onSelect).toHaveBeenCalledWith(sampleSuggestions[1]);
  });

  it("clamps oversized selectedIndex to the last option", async () => {
    await act(async () => {
      root.render(
        <SlashMethodMenu
          slashMenu={{ ...baseMenu, selectedIndex: 99 }}
          suggestions={sampleSuggestions}
          onSelect={() => {}}
        />,
      );
    });

    const options = Array.from(container.querySelectorAll('[role="option"]'));
    expect(options[2].getAttribute("aria-selected")).toBe("true");
  });
});

describe("clampSlashMenuPosition", () => {
  it("clamps menu coordinates near bottom-right viewport edges", () => {
    const clamped = clampSlashMenuPosition(1200, 750, 1280, 800);
    expect(clamped.x).toBe(1280 - 320 - 8);
    expect(clamped.y).toBe(800 - 290 - 8);
  });

  it("keeps positive coordinates well inside normal viewports untouched plus bottom offset", () => {
    const pos = clampSlashMenuPosition(240, 180, 1440, 900);
    expect(pos).toEqual({ x: 240, y: 186 });
  });
});
