import { describe, expect, it } from "vitest";
import { normalizeAiFragmentOutput, parseThinkingFromResponse } from "./aiText";

describe("parseThinkingFromResponse", () => {
  it("separates a closed thinking block from the answer", () => {
    expect(parseThinkingFromResponse("<think>reasoning</think>Answer")).toEqual({
      thinking: "reasoning",
      response: "Answer",
    });
  });

  it("does not leak an unclosed thinking tail", () => {
    expect(parseThinkingFromResponse("<think>still thinking")).toEqual({
      thinking: "still thinking",
      response: "",
    });
    expect(parseThinkingFromResponse("Answer<think>still thinking")).toEqual({
      thinking: "still thinking",
      response: "Answer",
    });
  });

  it("returns no thinking block for normal content", () => {
    expect(parseThinkingFromResponse("Just an answer")).toEqual({
      thinking: null,
      response: "Just an answer",
    });
  });
});

describe("normalizeAiFragmentOutput", () => {
  it("strips closed thinking blocks", () => {
    expect(normalizeAiFragmentOutput("<think>reasoning</think>Answer", "old")).toBe("Answer");
  });

  it("strips an unterminated thinking block instead of inserting it", () => {
    expect(normalizeAiFragmentOutput("<think>still thinking", "old")).toBe("");
  });

  it("strips code fences with non-letter info strings", () => {
    expect(normalizeAiFragmentOutput("```c++\nint x = 1;\n```", "old")).toBe("int x = 1;");
  });

  it("handles a thinking block followed by a fenced answer", () => {
    expect(
      normalizeAiFragmentOutput("<think>reasoning</think>\n```json5\n{ \"a\": 1 }\n```", "old"),
    ).toBe("{ \"a\": 1 }");
  });
});
