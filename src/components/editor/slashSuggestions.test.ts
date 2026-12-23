import { describe, expect, it } from "vitest";
import enSeed from "../../../public/method-bank.json";
import deSeed from "../../../public/method-bank.de.json";
import { parseMethodBankSeed } from "../../utils/methodBank";
import { extractSlashQuery, getSlashSuggestionsForType } from "./methodDropHelpers";

const enBank = parseMethodBankSeed(enSeed);
const deBank = parseMethodBankSeed(deSeed);

describe("slash command query parsing", () => {
  it("accepts German umlauts, sharp s, combining marks and hyphens", () => {
    expect(extractSlashQuery("/Hörverstehen")).toBe("Hörverstehen");
    expect(extractSlashQuery("Frage /Übung")).toBe("Übung");
    expect(extractSlashQuery("Text /Diskussion")).toBe("Diskussion");
    expect(extractSlashQuery("/groß-Übung_2")).toBe("groß-Übung_2");
    expect(extractSlashQuery("/Ho\u0308rverstehen")).toBe("Ho\u0308rverstehen");
    expect(extractSlashQuery("/")).toBe("");
  });

  it("ignores non-command slashes and partial words", () => {
    expect(extractSlashQuery("Und/oder")).toBeNull();
    expect(extractSlashQuery("Text ohne Kommando")).toBeNull();
    expect(extractSlashQuery("Text /foo ")).toBeNull();
  });
});

describe("slash method suggestions", () => {
  it("ranks exact titles above prefix, title substring and description matches", () => {
    const enQuiz = getSlashSuggestionsForType(enBank, "method", "Quiz");
    expect(enQuiz[0]?.title).toBe("Quiz");

    const deDiscussion = getSlashSuggestionsForType(deBank, "method", "Diskussion");
    expect(deDiscussion[0]?.title).toBe("Diskussion");

    const deListening = getSlashSuggestionsForType(deBank, "method", "Hörverstehen");
    expect(deListening[0]?.title).toBe("Hörverstehen");

    const dePractice = getSlashSuggestionsForType(deBank, "phase", "Übung");
    expect(dePractice.length).toBeGreaterThan(0);
  });

  it("normalizes decomposed umlauts and keeps original ordering within a rank", () => {
    const composed = getSlashSuggestionsForType(deBank, "method", "Hörverstehen");
    const decomposed = getSlashSuggestionsForType(deBank, "method", "Ho\u0308rverstehen");
    expect(decomposed.map((item) => item.id)).toEqual(composed.map((item) => item.id));
    expect(decomposed[0]?.title).toBe("Hörverstehen");

    const practiceMatches = deBank.filter(
      (item) =>
        item.type === "method" &&
        [item.title, item.summary, item.description].some((value) =>
          value.toLowerCase().includes("übung"),
        ),
    );
    const titleMatches = practiceMatches.filter((item) =>
      item.title.toLowerCase().includes("übung"),
    );
    const contentOnlyMatches = practiceMatches.filter(
      (item) => !item.title.toLowerCase().includes("übung"),
    );
    const practice = getSlashSuggestionsForType(deBank, "method", "Übung");
    expect(practice.map((item) => item.id)).toEqual(
      [...titleMatches, ...contentOnlyMatches].map((item) => item.id),
    );
  });

  it("replays every shipped entry with exact-title rank and recall in both languages", () => {
    for (const bank of [enBank, deBank]) {
      expect(bank).toHaveLength(101);
      for (const entry of bank) {
        const suggestions = getSlashSuggestionsForType(bank, entry.type, entry.title);
        expect(suggestions.length).toBeGreaterThan(0);
        expect(suggestions[0]?.title).toBe(entry.title);
        expect(suggestions[0]?.id).toBe(entry.id);
      }
    }
  });

  it("keeps column filtering and empty-query ordering unchanged", () => {
    for (const bank of [enBank, deBank]) {
      for (const type of ["phase", "method", "socialForm"] as const) {
        const unfiltered = bank.filter((entry) => entry.type === type).slice(0, 30);
        expect(
          getSlashSuggestionsForType(bank, type, "").map((entry) => entry.id),
        ).toEqual(unfiltered.map((entry) => entry.id));

        const filtered = getSlashSuggestionsForType(bank, type, "a");
        expect(filtered.length).toBeGreaterThan(0);
        expect(filtered.every((entry) => entry.type === type)).toBe(true);
      }
    }
  });

  it("keeps time suggestions working with case and Unicode-aware matching", () => {
    const times = getSlashSuggestionsForType(enBank, "time", "10");
    expect(times.map((entry) => entry.title)).toEqual(["10 min"]);
    expect(times[0]?.id).toBe("time-10min");
  });
});
