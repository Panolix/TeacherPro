// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Table } from "@tiptap/extension-table";
import { TableRow } from "@tiptap/extension-table-row";
import { TableCell } from "@tiptap/extension-table-cell";
import { TableHeader } from "@tiptap/extension-table-header";
import { afterEach, describe, expect, it } from "vitest";
import { insertMaterialCitationIntoEditor } from "./materialCitation";

const editors: Editor[] = [];

function createEditor(materialCellContent: string): Editor {
  const editor = new Editor({
    extensions: [StarterKit, Table, TableRow, TableHeader, TableCell],
    content: `
      <table>
        <tbody>
          <tr>
            <th><p>ZEIT</p></th>
            <th><p>PHASE</p></th>
            <th><p>MEDIEN</p></th>
          </tr>
          <tr>
            <td><p>10 min</p></td>
            <td><p>Einstieg</p></td>
            <td>${materialCellContent}</td>
          </tr>
        </tbody>
      </table>
    `,
  });
  editors.push(editor);
  return editor;
}

function findTextPos(editor: Editor, needle: string): number {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found >= 0) return false;
    if (node.isText && node.text?.includes(needle)) {
      found = pos + node.text.indexOf(needle);
      return false;
    }
    return true;
  });
  if (found < 0) throw new Error(`Text not found: ${needle}`);
  return found;
}

function materialCellTexts(editor: Editor): string[] {
  const table = editor.state.doc.child(0);
  const bodyRow = table.child(1);
  const materialCell = bodyRow.child(2);
  const texts: string[] = [];
  materialCell.forEach((child) => texts.push(child.textContent));
  return texts;
}

afterEach(() => {
  while (editors.length > 0) editors.pop()?.destroy();
});

describe("insertMaterialCitationIntoEditor", () => {
  it("appends a new paragraph instead of raw newline text in a non-empty cell", () => {
    const editor = createEditor("<p>Buch S. 12</p>");
    editor.commands.setTextSelection(findTextPos(editor, "Einstieg"));

    const result = insertMaterialCitationIntoEditor(editor, "Arbeitsblatt 3");

    expect(result).toEqual({ ok: true, target: "material-cell" });
    expect(materialCellTexts(editor)).toEqual(["Buch S. 12", "Arbeitsblatt 3"]);
  });

  it("still fills an empty material cell", () => {
    const editor = createEditor("<p></p>");
    editor.commands.setTextSelection(findTextPos(editor, "Einstieg"));

    const result = insertMaterialCitationIntoEditor(editor, "Arbeitsblatt 3");

    expect(result).toEqual({ ok: true, target: "material-cell" });
    expect(materialCellTexts(editor).join("")).toBe("Arbeitsblatt 3");
  });
});
