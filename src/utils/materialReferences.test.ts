import { describe, expect, it } from "vitest";
import {
  collectLessonMaterialReferences,
  collectMindmapMaterialReferences,
  materialReferenceMatchesRename,
} from "./materialReferences";

describe("materialReferenceMatchesRename", () => {
  it("matches the material itself and descendants of a renamed folder", () => {
    expect(materialReferenceMatchesRename("Folder/Unit.pdf", "Folder/Unit.pdf")).toBe(true);
    expect(materialReferenceMatchesRename("Folder/Unit.pdf", "Folder")).toBe(true);
    expect(materialReferenceMatchesRename("Folder/Sub/Deep.pdf", "Folder")).toBe(true);
    expect(materialReferenceMatchesRename("Folder\\Sub\\Deep.pdf", "Folder")).toBe(true);
  });

  it("does not match same-named materials elsewhere or shared prefixes", () => {
    expect(materialReferenceMatchesRename("Other/Unit.pdf", "Folder/Unit.pdf")).toBe(false);
    expect(materialReferenceMatchesRename("Folder/Unit.pdf.bak", "Folder/Unit.pdf")).toBe(false);
    expect(materialReferenceMatchesRename("Folder2/Unit.pdf", "Folder")).toBe(false);
    expect(materialReferenceMatchesRename("Other/Folder/Unit.pdf", "Folder")).toBe(false);
  });
});

describe("collectLessonMaterialReferences", () => {
  it("finds nested material-link nodes and ignores unrelated lesson content", () => {
    const lesson = {
      version: 1,
      metadata: { topic: "Cells" },
      content: {
        type: "doc",
        content: [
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
                        content: [
                          { type: "materialLink", attrs: { filePath: "Biology/Cells.pdf" } },
                          { type: "text", text: " and " },
                          { type: "materialLink", attrs: { fileName: "Worksheet.pdf" } },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    };

    expect(collectLessonMaterialReferences(lesson)).toEqual([
      "Biology/Cells.pdf",
      "Worksheet.pdf",
    ]);
  });
});

describe("collectMindmapMaterialReferences", () => {
  it("finds material paths on mindmap nodes only", () => {
    const mindmap = {
      version: 1,
      nodes: [
        { id: "text", data: { label: "Text node" }, position: { x: 0, y: 0 } },
        { id: "mat", data: { materialPath: "Biology/Cells.pdf" }, position: { x: 1, y: 2 } },
        { id: "mat2", data: { materialPath: "Biology/Leaf.pdf" }, position: { x: 3, y: 4 } },
      ],
      edges: [],
    };

    expect(collectMindmapMaterialReferences(mindmap)).toEqual([
      "Biology/Cells.pdf",
      "Biology/Leaf.pdf",
    ]);
  });
});
