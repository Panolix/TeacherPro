import { describe, expect, it } from "vitest";
import type { LessonData } from "./types";
import { buildLessonSearchText, collectTipTapText } from "./searchIndexHelpers";
import { computeSidebarSearchResults } from "../components/sidebar/sidebarTreeSearch";

const richDoc = {
  type: "doc",
  content: [
    {
      type: "heading",
      attrs: { level: 1 },
      content: [{ type: "text", text: "Überprüfung" }],
    },
    {
      type: "paragraph",
      content: [
        { type: "text", text: "Weimar Republic ", marks: [{ type: "bold" }] },
        { type: "text", text: "and reform", marks: [{ type: "italic" }] },
      ],
    },
    {
      type: "bulletList",
      content: [
        {
          type: "listItem",
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: "Erste Liste" }],
            },
          ],
        },
        {
          type: "listItem",
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: "Zweiter Punkt" }],
            },
          ],
        },
      ],
    },
    {
      type: "table",
      content: [
        {
          type: "tableRow",
          content: [
            {
              type: "tableCell",
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: "Tabellenzelle" }],
                },
              ],
            },
            {
              type: "tableCell",
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text: "Table cell" }],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
};

const metadata = {
  createdAt: "2026-01-01T12:00:00.000Z",
  plannedFor: null,
  subject: "History",
  className: "9a",
  period: "2",
  room: "204",
  topic: "Weimar",
};

const modernLesson = {
  version: 1,
  id: "modern",
  metadata,
  notes: "Quellen lesen",
  content: richDoc,
} as unknown as LessonData;

const legacyLesson = richDoc;

function searchFor(indexText: string, query: string) {
  const entry = {
    name: "Lesson.json",
    relativePath: "Lesson.json",
    isDirectory: false,
    children: [],
  };
  return computeSidebarSearchResults({
    searchQuery: query,
    lessonTree: [entry],
    mindmapTree: [],
    materials: [],
    trashEntries: [],
    lessonSearchIndex: { "Lesson.json": indexText },
    mindmapSearchIndex: {},
  });
}

describe("lesson search indexing", () => {
  it("collects text recursively from arrays and nodes", () => {
    const chunks: string[] = [];
    collectTipTapText(richDoc.content, chunks);
    expect(chunks).toEqual([
      "Überprüfung",
      "Weimar Republic",
      "and reform",
      "Erste Liste",
      "Zweiter Punkt",
      "Tabellenzelle",
      "Table cell",
    ]);
  });

  it("indexes legacy raw TipTap documents like modern wrapped lessons", () => {
    const modernText = buildLessonSearchText(modernLesson);
    const legacyText = buildLessonSearchText(legacyLesson);
    expect(legacyText).toContain("überprüfung");
    expect(legacyText).toContain("weimar republic");
    expect(legacyText).toContain("and reform");
    expect(legacyText).toContain("erste liste");
    expect(legacyText).toContain("zweiter punkt");
    expect(legacyText).toContain("tabellenzelle");
    expect(legacyText).toContain("table cell");

    // Metadata/notes only exist on the modern wrapper; the body portion must
    // still produce identical search matches for every query.
    for (const query of [
      "überprüfung",
      "weimar",
      "erste liste",
      "zweiter punkt",
      "tabellenzelle",
      "table cell",
    ]) {
      const modernResults = searchFor(modernText, query);
      const legacyResults = searchFor(legacyText, query);
      expect(legacyResults).toHaveLength(1);
      expect(modernResults).toHaveLength(1);
      expect(legacyResults[0]).toMatchObject({
        kind: "lesson",
        name: "Lesson.json",
        relativePath: "Lesson.json",
      });
      expect(modernResults[0]).toMatchObject({
        kind: "lesson",
        name: "Lesson.json",
        relativePath: "Lesson.json",
      });
    }
  });

  it("keeps German umlauts and sharp s searchable in legacy bodies", () => {
    const text = buildLessonSearchText({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "Großübung Straße" }],
        },
      ],
    });
    expect(text).toContain("großübung");
    expect(text).toContain("straße");
  });
});
