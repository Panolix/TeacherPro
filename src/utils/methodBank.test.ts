import { describe, expect, it } from "vitest";
import { parseMethodBankSeed, sortMethodBankItems, type MethodBankItem } from "./methodBank";

const entry = (id: string, type: MethodBankItem["type"]): MethodBankItem => ({
  id,
  type,
  title: id,
  summary: "summary",
  description: "description",
  duration: "5 min",
});

describe("method bank ordering", () => {
  it("orders unfiltered entries by Phase, Method, Social form and keeps order within a type", () => {
    const parsed = parseMethodBankSeed([
      entry("phase-1", "phase"),
      entry("social-1", "socialForm"),
      entry("method-1", "method"),
      entry("phase-2", "phase"),
      entry("social-2", "socialForm"),
      entry("method-2", "method"),
    ]);

    expect(parsed.map((item) => item.id)).toEqual([
      "phase-1",
      "phase-2",
      "method-1",
      "method-2",
      "social-1",
      "social-2",
    ]);
  });

  it("sorts already-normalized items without mutating the input", () => {
    const items = [entry("social-1", "socialForm"), entry("method-1", "method"), entry("phase-1", "phase")];
    const sorted = sortMethodBankItems(items);

    expect(sorted.map((item) => item.type)).toEqual(["phase", "method", "socialForm"]);
    expect(items.map((item) => item.type)).toEqual(["socialForm", "method", "phase"]);
  });
});
