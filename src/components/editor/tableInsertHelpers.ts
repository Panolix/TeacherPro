import type { Editor as TipTapEditor, JSONContent } from "@tiptap/react";

/**
 * When the selection sits inside a table, return the position right after the
 * enclosing table so a new table can be inserted as a sibling instead of being
 * nested inside the current cell (which breaks the lesson sheet layout).
 */
export function resolveAfterTableInsertPos(
  state: TipTapEditor["state"],
): number | null {
  const { $from } = state.selection;
  let afterPos: number | null = null;
  // Walk outward so nested tables resolve to the outermost table's end.
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if ($from.node(depth).type.name === "table") {
      afterPos = $from.after(depth);
    }
  }
  return afterPos;
}

/** Build a plain TipTap table node for custom row/column counts. */
export function buildCustomTableContent(
  rows: number,
  cols: number,
  withHeaderRow: boolean,
): JSONContent {
  const rowNodes: JSONContent[] = [];
  for (let rowIndex = 0; rowIndex < rows; rowIndex += 1) {
    const cellType = withHeaderRow && rowIndex === 0 ? "tableHeader" : "tableCell";
    const cells: JSONContent[] = [];
    for (let colIndex = 0; colIndex < cols; colIndex += 1) {
      cells.push({ type: cellType, content: [{ type: "paragraph" }] });
    }
    rowNodes.push({ type: "tableRow", content: cells });
  }
  return { type: "table", content: rowNodes };
}
