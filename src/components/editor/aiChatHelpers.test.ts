import { describe, expect, it } from "vitest";
import type { ScoredChunk } from "../../store";
import {
  citationLabel,
  dedupeRagCitations,
  estimateTokens,
  filterCitedSources,
  formatRagExcerpts,
  formatSectionLabel,
  selectBoundedHistoryMessages,
} from "./aiChatHelpers";
import type { AiChatMessage } from "./AiChatPanel";

const a = { source: "Arbeitsblatt3.2.pdf", page: 2 };
const b = { source: "the_passive_voice_6.pdf", page: 1 };
const c = { source: "Der_Bauernkrieg.pdf", page: 10 };

describe("filterCitedSources", () => {
  it("keeps only citations referenced inline in the answer", () => {
    const answer = "Frauen galten als Besitz des Mannes [Arbeitsblatt3.2.pdf, p.2].";
    expect(filterCitedSources(answer, [a, b, c])).toEqual([a]);
  });

  it("matches optional spacing and page dot variations case-insensitively", () => {
    const answer = "Example [THE_PASSIVE_VOICE_6.PDF, p. 1] and [Arbeitsblatt3.2.pdf,p.2]";
    expect(filterCitedSources(answer, [a, b])).toEqual([a, b]);
  });

  it("does not treat page 10 as a citation of page 1", () => {
    const d = { source: "the_passive_voice_6.pdf", page: 10 };
    const answer = "Only [the_passive_voice_6.pdf, p.10] cited";
    expect(filterCitedSources(answer, [b, d])).toEqual([d]);
  });

  it("matches German S. page citations", () => {
    const answer = "Frauen galten als Besitz des Mannes [Arbeitsblatt3.2.pdf, S. 2].";
    expect(filterCitedSources(answer, [a, b, c])).toEqual([a]);
    expect(filterCitedSources("[Arbeitsblatt3.2.pdf, S.2]", [a, b])).toEqual([a]);
  });

  it("falls back to all retrieved sources when the model did not cite inline", () => {
    expect(filterCitedSources("No inline references here.", [a, b])).toEqual([a, b]);
    expect(filterCitedSources("", [a, b])).toEqual([a, b]);
    expect(filterCitedSources("text", [])).toEqual([]);
  });
});

describe("selectBoundedHistoryMessages", () => {
  const message = (id: string, text: string): AiChatMessage => ({
    id,
    role: "user",
    text,
    timestamp: 0,
  });

  it("enforces the token budget from the very first candidate", () => {
    const huge = message("huge", "x".repeat(1000));
    expect(selectBoundedHistoryMessages([huge], 10, 100)).toEqual({
      messages: [],
      tokens: 0,
    });
    expect(selectBoundedHistoryMessages([huge], 10, 0)).toEqual({
      messages: [],
      tokens: 0,
    });
    expect(selectBoundedHistoryMessages([huge], 10, -10)).toEqual({
      messages: [],
      tokens: 0,
    });
  });

  it("keeps newest messages that fit and drops older ones", () => {
    const oldest = message("old", "a".repeat(350)); // 100 tokens
    const middle = message("mid", "b".repeat(350)); // 100 tokens
    const newest = message("new", "c".repeat(175)); // 50 tokens
    const result = selectBoundedHistoryMessages([oldest, middle, newest], 10, 150);
    expect(result.messages.map((m) => m.id)).toEqual(["mid", "new"]);
    expect(result.tokens).toBe(150);
    expect(result.tokens).toBeLessThanOrEqual(150);
  });

  it("honors the message count limit after filtering by tokens", () => {
    const messages = [
      message("one", "a".repeat(35)),
      message("two", "b".repeat(35)),
      message("three", "c".repeat(35)),
    ];
    const result = selectBoundedHistoryMessages(messages, 2, 1000);
    expect(result.messages.map((m) => m.id)).toEqual(["two", "three"]);
  });
});

describe("formatRagExcerpts", () => {
  const chunk = (index: number, text = "Wissensinhalt"): ScoredChunk =>
    ({
      id: `chunk-${index}`,
      text,
      source: `Doc${index}.pdf`,
      page: index,
      subject: "History",
      grade: "9a",
      topic: "Rome",
      score: 1,
    });

  it("returns no excerpts when the remaining budget is zero or negative", () => {
    expect(formatRagExcerpts([chunk(1), chunk(2)], "History > 9a", 0)).toEqual({
      ragContext: "",
      includedResults: [],
      ragTokens: 0,
    });
    expect(formatRagExcerpts([chunk(1)], "History > 9a", -50)).toEqual({
      ragContext: "",
      includedResults: [],
      ragTokens: 0,
    });
  });

  it("never returns content above its token budget", () => {
    const results = [chunk(1), chunk(2), chunk(3)];
    const zero = formatRagExcerpts(results, "History > 9a", 0);
    expect(zero.includedResults).toEqual([]);

    const firstOnly = formatRagExcerpts([results[0]], "History > 9a", 1000);
    const exactFirstBudget = firstOnly.ragTokens;
    const one = formatRagExcerpts(results, "History > 9a", exactFirstBudget);
    expect(one.includedResults).toHaveLength(1);
    expect(one.ragTokens).toBeLessThanOrEqual(exactFirstBudget);
    expect(estimateTokens(one.ragContext)).toBe(one.ragTokens);

    const many = formatRagExcerpts(results, "History > 9a", 1000);
    expect(many.includedResults).toHaveLength(3);
    expect(many.ragTokens).toBeLessThanOrEqual(1000);
    expect(many.ragContext).toContain("matches=\"3\"");
  });

  it("fits the entire available budget when only the first excerpt fits", () => {
    const results = [chunk(1, "x".repeat(210)), chunk(2, "y".repeat(210))];
    const first = formatRagExcerpts([results[0]], "History > 9a", 200);
    expect(first.includedResults).toHaveLength(1);
    expect(first.ragTokens).toBeLessThanOrEqual(200);
    const two = formatRagExcerpts(results, "History > 9a", 200);
    expect(two.includedResults).toHaveLength(1);
    expect(two.ragContext).toBe(first.ragContext);
  });

  it("does not collapse same-named citations from different hierarchy scopes", () => {
    const sameName = (id: string, topic: string): ScoredChunk => ({
      ...chunk(1),
      id,
      topic,
    });
    const citations = dedupeRagCitations([
      sameName("a", "Test"),
      sameName("b", "Grammar"),
      sameName("c", "Test"),
    ]);
    expect(citations).toEqual([
      { source: "Doc1.pdf", page: 1, subject: "History", grade: "9a", topic: "Test" },
      { source: "Doc1.pdf", page: 1, subject: "History", grade: "9a", topic: "Grammar" },
    ]);
    expect(citations.map(c => citationLabel(c, citations))).toEqual(["9a/Test/Doc1.pdf", "9a/Grammar/Doc1.pdf"]);
    const results = [sameName("a", "Test"), sameName("b", "Grammar")];
    const context = formatRagExcerpts(results, "History", 500);
    expect(context.ragContext).toContain("[9a/Grammar/Doc1.pdf, p.1]");
    const cited = filterCitedSources("[9a/Grammar/Doc1.pdf, p.1]", citations);
    expect(cited).toEqual([citations[1]]);
    expect(citationLabel(cited[0], cited)).toBe("Doc1.pdf");
    expect(filterCitedSources("[Doc1.pdf, p.1]", citations)).toEqual(citations);
    const tight = formatRagExcerpts(results, "History", context.ragTokens - 1);
    expect(tight.includedResults).toHaveLength(1);
    expect(tight.ragContext).toContain("[Doc1.pdf, p.1]");
  });

  it("formats and matches printed_page and section_label when present", () => {
    const loreChunk: ScoredChunk = {
      ...chunk(46, "Mauerbau 1961"),
      source: "Entdecken.pdf",
      printed_page: "42",
      section_label: "Kapitel 3 · Ex. 1.2",
    };
    const ctx = formatRagExcerpts([loreChunk], "History", 500);
    expect(ctx.ragContext).toContain('printed_page="42"');
    expect(ctx.ragContext).toContain('section="Kapitel 3 · Ex. 1.2"');
    expect(ctx.ragContext).toContain("[Entdecken.pdf, p.42 · Kapitel 3 · Ex. 1.2]");
    const citations = dedupeRagCitations([loreChunk]);
    expect(filterCitedSources("Siehe [Entdecken.pdf, p.42].", citations)).toEqual(citations);
    expect(filterCitedSources("Siehe [Entdecken.pdf, p.46].", citations)).toEqual(citations);
    const deCtx = formatRagExcerpts([loreChunk], "Geschichte", 500, "de");
    expect(deCtx.ragContext).toContain("[Entdecken.pdf, S.42 · Kapitel 3 · Aufg. 1.2]");
    expect(filterCitedSources("Siehe [Entdecken.pdf, S. 42].", citations)).toEqual(citations);
  });

  it("uses the German page prefix for German excerpts", () => {
    const de = formatRagExcerpts([chunk(42)], "Geschichte", 500, "de");
    expect(de.ragContext).toContain("[Doc42.pdf, S.42]");
  });
});

describe("formatSectionLabel", () => {
  it("localizes Lore label tokens in German without translating chapter names", () => {
    expect(formatSectionLabel("Kapitel 3 · Ex. 1.2 · exercise · AI-rescued", "de")).toBe(
      "Kapitel 3 · Aufg. 1.2 · Aufgabe · KI-gerettet",
    );
    expect(formatSectionLabel("Exercise 5 · Ex. 1 · solution · AI-rescued", "de")).toBe(
      "Exercise 5 · Aufg. 1 · Lösung · KI-gerettet",
    );
    expect(formatSectionLabel("Kapitel 3 · Ex. 1.2 · exercise · AI-rescued", "en")).toBe(
      "Kapitel 3 · Ex. 1.2 · exercise · AI-rescued",
    );
  });
});
