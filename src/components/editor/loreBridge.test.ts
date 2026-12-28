import { describe, expect, it } from "vitest";
import { loreHitsToScoredChunks, type LoreBridgeHit } from "./loreBridge";

describe("loreHitsToScoredChunks", () => {
  it("preserves chapter, exercise, linked solution, media, printed page, and AI-rescue provenance", () => {
    const hits: LoreBridgeHit[] = [
      {
        chunkId: "u-123",
        bookSlug: "entdecken-9-10",
        bookTitle: "Entdecken und Verstehen 9–10",
        chapter: "Kapitel 3",
        section: "Die Berliner Mauer",
        pages: "46–47",
        spreadPages: "46–47",
        printedPages: "42–43",
        kind: "exercise",
        exerciseLabel: "1.2",
        text: "Vergleiche die beiden Quellen zum Mauerbau.",
        score: 4.5,
        denseScore: 0.84,
        verbatim: false,
        hasMedia: true,
        mediaSummary: "figure: Grenzanlagen 1961",
        linkedSolution: {
          chunkId: "s-456",
          pages: "212",
          printedPages: "208",
          text: "Quelle A betont Sicherheitsinteressen, Quelle B Freiheitsrechte.",
          verbatim: true,
        },
      },
    ];

    const [chunk] = loreHitsToScoredChunks(hits);
    expect(chunk.id).toBe("lore:u-123");
    expect(chunk.source).toBe("Entdecken und Verstehen 9–10");
    expect(chunk.page).toBe(46);
    expect(chunk.printed_page).toBe("42–43");
    expect(chunk.section_label).toBe("Kapitel 3 · Die Berliner Mauer · Ex. 1.2 · exercise · AI-rescued");
    expect(chunk.text).toContain("[Media: figure: Grenzanlagen 1961]");
    expect(chunk.text).toContain("[Linked Solution · p.208]: Quelle A betont Sicherheitsinteressen");
    expect(chunk.dense_score).toBe(0.84);
  });

  it("localizes Lore media and solution labels in German", () => {
    const [chunk] = loreHitsToScoredChunks(
      [
        {
          chunkId: "u-de",
          bookSlug: "b",
          bookTitle: "Buch",
          chapter: null,
          section: null,
          pages: "12",
          spreadPages: null,
          printedPages: "10",
          kind: "exercise",
          exerciseLabel: "1",
          text: "Aufgabe",
          score: 1,
          denseScore: null,
          verbatim: true,
          hasMedia: true,
          mediaSummary: "1 figure",
          linkedSolution: {
            chunkId: "s-de",
            pages: "99",
            printedPages: "95",
            text: "Lösung",
            verbatim: false,
          },
        },
      ],
      "de",
    );
    expect(chunk.text).toContain("[Medien: 1 figure]");
    expect(chunk.text).toContain("[Verknüpfte Lösung · S.95 · KI-gerettet]: Lösung");
    expect(chunk.text).not.toContain("Linked Solution");
    expect(chunk.text).not.toContain("AI-rescued");
  });

  it("falls back to spreadPages when printedPages is absent", () => {
    const [chunk] = loreHitsToScoredChunks([
      {
        chunkId: "u-2",
        bookSlug: "b",
        bookTitle: "Book B",
        chapter: null,
        section: "Section A",
        pages: "12",
        spreadPages: "12–13",
        printedPages: null,
        kind: "explanation",
        exerciseLabel: null,
        text: "Text",
        score: 1,
        denseScore: null,
        verbatim: true,
        hasMedia: false,
        mediaSummary: null,
        linkedSolution: null,
      },
    ]);
    expect(chunk.printed_page).toBe("12–13");
    expect(chunk.section_label).toBe("Section A");
  });
});
