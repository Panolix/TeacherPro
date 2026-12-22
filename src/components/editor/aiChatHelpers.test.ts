import { describe, expect, it } from "vitest";
import { filterCitedSources } from "./aiChatHelpers";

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

  it("falls back to all retrieved sources when the model did not cite inline", () => {
    expect(filterCitedSources("No inline references here.", [a, b])).toEqual([a, b]);
    expect(filterCitedSources("", [a, b])).toEqual([a, b]);
    expect(filterCitedSources("text", [])).toEqual([]);
  });
});
