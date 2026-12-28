import { describe, expect, it } from "vitest";
import {
  deriveRagQueryHints,
  extractGradeFromQuery,
  matchLocalGradeFolder,
  parseGradeFromClassName,
} from "./ragQueryHints";
import { formatMaterialCitation } from "./materialCitation";
import { parseLessonNotes, plainNotesToHtml, serializeLessonNotes } from "./notesFormat";

describe("ragQueryHints", () => {
  it("extracts grade from German and English class strings", () => {
    expect(parseGradeFromClassName("8a")).toBe(8);
    expect(parseGradeFromClassName("Klasse 10b")).toBe(10);
    expect(parseGradeFromClassName("9-10")).toBe(9);
    expect(parseGradeFromClassName("")).toBeNull();
  });

  it("strips explicit grade phrases from lexical queries", () => {
    expect(extractGradeFromQuery("Industrialisierung Klasse 8")).toEqual({
      grade: 8,
      cleanedQuery: "Industrialisierung",
    });
    expect(extractGradeFromQuery("Hyperinflation (Class 9) exercises")).toEqual({
      grade: 9,
      cleanedQuery: "Hyperinflation exercises",
    });
    expect(extractGradeFromQuery("10. Klasse Weimarer Republik")).toEqual({
      grade: 10,
      cleanedQuery: "Weimarer Republik",
    });
  });

  it("prefers prompt grade/subject over lesson metadata", () => {
    const hints = deriveRagQueryHints({
      query: "Industrialisierung Klasse 8 Geschichte",
      lessonSubject: "Physik",
      lessonClassName: "10a",
      localDatabases: [{ subject: "Geschichte", grades: [], files: [] }],
      loreBooks: [
        {
          slug: "ev-7-8",
          title: "Entdecken und Verstehen 7-8",
          subject: "Geschichte",
          grades: ["7", "8"],
          pageCount: 240,
          unitCount: 300,
          materialType: "textbook",
        },
      ],
    });
    expect(hints.grade).toBe(8);
    expect(hints.gradeFromQuery).toBe(true);
    expect(hints.cleanedQuery).toBe("Industrialisierung Geschichte");
    expect(hints.matchedLocalSubject).toBe("Geschichte");
    expect(hints.matchedLoreSubject).toBe("Geschichte");
  });

  it("matches single and range Local DB grade folders", () => {
    const db = {
      subject: "Geschichte",
      files: [],
      grades: [
        { name: "Klasse 7-8", topics: [], files: [] },
        { name: "Klasse 9", topics: [], files: [] },
      ],
    };
    expect(matchLocalGradeFolder(db, 8)).toBe("Klasse 7-8");
    expect(matchLocalGradeFolder(db, 9)).toBe("Klasse 9");
    expect(matchLocalGradeFolder(db, 11)).toBeNull();
  });
});

describe("formatMaterialCitation", () => {
  it("formats compact German and English material references without AI-rescued tag", () => {
    const citation = {
      source: "Entdecken und Verstehen 9-10",
      page: 42,
      printed_page: "40-41",
      section_label: "Krisenjahr 1923 · Ex. 2 · AI-rescued",
    };
    expect(formatMaterialCitation(citation, "de")).toBe(
      "Entdecken und Verstehen 9-10, S. 40-41 — Krisenjahr 1923 · Aufg. 2",
    );
    expect(formatMaterialCitation(citation, "en")).toBe(
      "Entdecken und Verstehen 9-10, p. 40-41 — Krisenjahr 1923 · Ex. 2",
    );
    expect(
      formatMaterialCitation(
        { ...citation, section_label: "Krisenjahr 1923 · Aufg. 2 · KI-gerettet" },
        "de",
      ),
    ).toBe("Entdecken und Verstehen 9-10, S. 40-41 — Krisenjahr 1923 · Aufg. 2");
  });
});

describe("notesFormat", () => {
  it("converts legacy plain Markdown notes including checklists to TipTap HTML", () => {
    const html = plainNotesToHtml("## Prep\n- [x] Print M2\n- [ ] Bring tape\n---\nBackup");
    expect(html).toContain("<h2>Prep</h2>");
    expect(html).toContain('data-type="taskList"');
    expect(html).toContain('data-checked="true"');
    expect(html).toContain('data-checked="false"');
    expect(html).toContain("<hr>");
  });

  it("round-trips rich HTML and pinned reminders inside lesson.notes", () => {
    const encoded = serializeLessonNotes({
      html: "<h2>Prep</h2><p>Note</p>",
      reminders: [{ id: "r1", tag: "prep", text: "Bring M2", pinned: true, done: false }],
    });
    const decoded = parseLessonNotes(encoded);
    expect(decoded.html).toBe("<h2>Prep</h2><p>Note</p>");
    expect(decoded.reminders).toHaveLength(1);
    expect(decoded.reminders[0].text).toBe("Bring M2");
    expect(serializeLessonNotes({ html: "<p></p>", reminders: [] })).toBe("");
  });
});
