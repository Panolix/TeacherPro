// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Table } from "@tiptap/extension-table";
import { TableRow } from "@tiptap/extension-table-row";
import { TableCell } from "@tiptap/extension-table-cell";
import { TableHeader } from "@tiptap/extension-table-header";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildCustomTableContent,
  resolveAfterTableInsertPos,
} from "./tableInsertHelpers";
import { resolveCurrentRowColumnInsertPos } from "./methodDropHelpers";

const TABLE_HTML = `
<table>
  <tbody>
    <tr><th><p>ZEIT</p></th><th><p>PHASE</p></th></tr>
    <tr><td><p>10 min</p></td><td><p>Einstieg</p></td></tr>
  </tbody>
</table>
<p>Abschluss</p>
`;

const editors: Editor[] = [];

function createEditor(content = TABLE_HTML): Editor {
  const editor = new Editor({
    extensions: [StarterKit, Table, TableRow, TableHeader, TableCell],
    content,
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

afterEach(() => {
  while (editors.length > 0) editors.pop()?.destroy();
});

describe("resolveAfterTableInsertPos", () => {
  it("returns the position after the enclosing table when the selection is inside it", () => {
    const editor = createEditor();
    editor.commands.setTextSelection(findTextPos(editor, "Einstieg"));

    const afterPos = resolveAfterTableInsertPos(editor.state);
    expect(afterPos).not.toBeNull();

    editor
      .chain()
      .focus()
      .insertContentAt(afterPos as number, buildCustomTableContent(2, 2, true))
      .run();

    let totalTables = 0;
    let nestedTables = 0;
    editor.state.doc.descendants((node, _pos, parent) => {
      if (node.type.name === "table") {
        totalTables += 1;
        if (parent && parent.type.name !== "doc") nestedTables += 1;
      }
      return true;
    });

    expect(totalTables).toBe(2);
    expect(nestedTables).toBe(0);
  });

  it("returns null when the selection is outside any table", () => {
    const editor = createEditor();
    editor.commands.setTextSelection(findTextPos(editor, "Abschluss"));
    expect(resolveAfterTableInsertPos(editor.state)).toBeNull();
  });
});

describe("resolveCurrentRowColumnInsertPos", () => {
  it("refuses to target the header row", () => {
    const editor = createEditor();
    editor.commands.setTextSelection(findTextPos(editor, "PHASE"));
    expect(resolveCurrentRowColumnInsertPos(editor.state, () => 1)).toBeNull();
  });

  it("targets body rows", () => {
    const editor = createEditor();
    editor.commands.setTextSelection(findTextPos(editor, "Einstieg"));
    expect(resolveCurrentRowColumnInsertPos(editor.state, () => 1)).not.toBeNull();
  });
});
