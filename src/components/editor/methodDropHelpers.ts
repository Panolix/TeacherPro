import type { Editor as TipTapEditor } from "@tiptap/react";
import type { MethodBankItem, MethodBankType } from "../../utils/methodBank";
import type { SlashMenuState } from "./SlashMethodMenu";

const SLASH_MENU_WIDTH = 320;
const SLASH_MENU_MAX_HEIGHT = 290;
const SLASH_MENU_MARGIN = 8;

const TIME_SUGGESTIONS = [
  "5 min",
  "10 min",
  "15 min",
  "20 min",
  "25 min",
  "30 min",
  "35 min",
  "40 min",
  "45 min",
  "50 min",
  "55 min",
  "60 min",
];

const SLASH_QUERY_PATTERN = /(?:^|\s)\/([\p{L}\p{M}\p{N}_-]*)$/u;

function normalizeSlashText(value: string): string {
  return value.normalize("NFC").toLowerCase();
}

/** Extract an in-progress `/query` at the end of text, accepting German letters and combining marks. */
export function extractSlashQuery(textBefore: string): string | null {
  const match = textBefore.match(SLASH_QUERY_PATTERN);
  return match ? (match[1] ?? "") : null;
}

/** Clamp the slash popover coordinates inside the current viewport, flipping upward when below overflows. */
export function clampSlashMenuPosition(
  left: number,
  bottom: number,
  viewportWidth: number,
  viewportHeight: number,
  top?: number,
  height: number = SLASH_MENU_MAX_HEIGHT,
): { x: number; y: number } {
  const maxX = Math.max(SLASH_MENU_MARGIN, viewportWidth - SLASH_MENU_WIDTH - SLASH_MENU_MARGIN);
  const maxY = Math.max(SLASH_MENU_MARGIN, viewportHeight - height - SLASH_MENU_MARGIN);
  const belowY = bottom + 6;
  const overflowsBelow = belowY + height + SLASH_MENU_MARGIN > viewportHeight;
  const rawY =
    overflowsBelow && typeof top === "number"
      ? top - height - 6
      : belowY;
  return {
    x: Math.max(SLASH_MENU_MARGIN, Math.min(left, maxX)),
    y: Math.max(SLASH_MENU_MARGIN, Math.min(rawY, maxY)),
  };
}

/** Build filtered slash-command suggestions for either the time column or a method-bank type. */
export function getSlashSuggestionsForType(
  methodBankItems: MethodBankItem[],
  requiredType: SlashMenuState["requiredType"] | string,
  query: string,
): MethodBankItem[] {
  const normalizedQuery = normalizeSlashText(query.trim());
  if (requiredType === "time") {
    const filtered = normalizedQuery
      ? TIME_SUGGESTIONS.filter((time) =>
          normalizeSlashText(time).includes(normalizedQuery),
        )
      : TIME_SUGGESTIONS;
    return filtered.slice(0, 12).map((time) => ({
      id: `time-${time.replace(/\s/g, "")}`,
      type: "method" as MethodBankType,
      title: time,
      summary: "",
      description: "",
      duration: time,
    }));
  }

  const candidates: Array<{
    entry: MethodBankItem;
    rank: number;
    originalIndex: number;
  }> = [];
  methodBankItems.forEach((entry, originalIndex) => {
    if (entry.type !== requiredType) {
      return;
    }
    if (!normalizedQuery) {
      candidates.push({ entry, rank: 0, originalIndex });
      return;
    }
    const title = normalizeSlashText(entry.title);
    const summary = normalizeSlashText(entry.summary);
    const description = normalizeSlashText(entry.description);
    let rank: number;
    if (title === normalizedQuery) {
      rank = 0;
    } else if (title.startsWith(normalizedQuery)) {
      rank = 1;
    } else if (title.includes(normalizedQuery)) {
      rank = 2;
    } else if (
      summary.includes(normalizedQuery) ||
      description.includes(normalizedQuery)
    ) {
      rank = 3;
    } else {
      return;
    }
    candidates.push({ entry, rank, originalIndex });
  });

  return candidates
    .sort((a, b) => a.rank - b.rank || a.originalIndex - b.originalIndex)
    .slice(0, 30)
    .map(({ entry }) => entry);
}

interface LessonCellContext {
  rowIndex: number;
  cellIndex: number;
}

function resolveLessonTableBodyCellContext(
  state: TipTapEditor["state"],
): LessonCellContext | null {
  const { $from } = state.selection;
  let cellDepth = -1;
  for (let depth = $from.depth; depth >= 0; depth -= 1) {
    const nodeName = $from.node(depth).type.name;
    if (nodeName === "tableCell" || nodeName === "tableHeader") {
      cellDepth = depth;
      break;
    }
  }

  if (cellDepth < 2 || $from.node(cellDepth).type.name !== "tableCell") {
    return null;
  }

  const rowDepth = cellDepth - 1;
  const tableDepth = rowDepth - 1;
  if ($from.node(rowDepth).type.name !== "tableRow" || $from.node(tableDepth).type.name !== "table") {
    return null;
  }

  const rowIndex = $from.index(tableDepth);
  if (rowIndex === 0) {
    return null;
  }

  return { rowIndex, cellIndex: $from.index(rowDepth) };
}

/** True when the selection sits inside a body row (`rowIndex > 0`) of a lesson table. */
export function isSelectionInLessonTableBody(state: TipTapEditor["state"]): boolean {
  return resolveLessonTableBodyCellContext(state) !== null;
}

/** Map the active lesson table body column index to its expected slash-command item type. */
export function getSelectionMethodColumnType(
  state: TipTapEditor["state"],
): MethodBankType | "time" | null {
  const context = resolveLessonTableBodyCellContext(state);
  if (!context) {
    return null;
  }
  if (context.cellIndex === 0) return "time";
  if (context.cellIndex === 1) return "phase";
  if (context.cellIndex === 2) return "method";
  if (context.cellIndex === 3) return "socialForm";
  return null;
}

/** Find the end-of-cell document position in the active table row for a target column index. */
export function resolveCurrentRowColumnInsertPos(
  state: TipTapEditor["state"],
  resolveColumnIndex: (cellCount: number) => number | null,
): number | null {
  const { selection, doc } = state;
  const { $from } = selection;

  let rowDepth = -1;
  for (let depth = $from.depth; depth >= 0; depth -= 1) {
    if ($from.node(depth).type.name === "tableRow") {
      rowDepth = depth;
      break;
    }
  }

  if (rowDepth < 1) {
    return null;
  }

  const tableDepth = rowDepth - 1;
  if ($from.node(tableDepth).type.name !== "table") {
    return null;
  }

  const tableNode = $from.node(tableDepth);
  const rowIndex = $from.index(tableDepth);
  // Row 0 is the header row (<th>); only body rows are valid drop targets.
  if (rowIndex === 0) {
    return null;
  }
  const rowNode = tableNode.child(rowIndex);
  if (!rowNode || rowNode.childCount === 0) {
    return null;
  }

  const targetColumnIndex = resolveColumnIndex(rowNode.childCount);
  if (targetColumnIndex === null || targetColumnIndex < 0 || rowNode.childCount <= targetColumnIndex) {
    return null;
  }

  const tableStart = $from.start(tableDepth);
  let rowStart = tableStart;
  for (let currentRowIndex = 0; currentRowIndex < rowIndex; currentRowIndex += 1) {
    rowStart += tableNode.child(currentRowIndex).nodeSize;
  }

  let cellStart = rowStart + 1;
  for (let cellIndex = 0; cellIndex < targetColumnIndex; cellIndex += 1) {
    cellStart += rowNode.child(cellIndex).nodeSize;
  }

  const cellNode = rowNode.child(targetColumnIndex);
  const insertPos = cellStart + cellNode.content.size;
  if (insertPos < 0 || insertPos > doc.content.size + 1) {
    return null;
  }

  return insertPos;
}

/** True when a resolved ProseMirror position sits inside a table cell or header. */
export function isDocPosInsideTableCell(
  doc: TipTapEditor["state"]["doc"],
  pos: number,
): boolean {
  const resolvedPos = doc.resolve(pos);
  for (let depth = resolvedPos.depth; depth > 0; depth -= 1) {
    const nodeName = resolvedPos.node(depth).type.name;
    if (nodeName === "tableCell" || nodeName === "tableHeader") {
      return true;
    }
  }
  return false;
}

/**
 * Resolve an insertion position from either the current table row column or pointer
 * coordinates inside the editor surface.
 */
export function resolveEditorDropTarget(
  editor: TipTapEditor,
  rowTargetPos: number | null,
  clientX?: number,
  clientY?: number,
): { targetPos: number; isInsideTableCell: boolean } {
  if (rowTargetPos !== null) {
    return { targetPos: rowTargetPos, isInsideTableCell: true };
  }

  let targetPos = editor.state.selection.from;
  let isInsideTableCell = false;

  if (typeof clientX === "number" && typeof clientY === "number") {
    const pointerTarget = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
    const tableCellElement = pointerTarget?.closest("td,th");

    if (tableCellElement && editor.view.dom.contains(tableCellElement)) {
      const firstParagraph = tableCellElement.querySelector("p");
      try {
        targetPos = firstParagraph
          ? editor.view.posAtDOM(firstParagraph, firstParagraph.childNodes.length)
          : editor.view.posAtDOM(tableCellElement, 0);
        isInsideTableCell = true;
      } catch {
        isInsideTableCell = false;
      }
    }

    if (!isInsideTableCell) {
      const coordsPos = editor.view.posAtCoords({ left: clientX, top: clientY });
      if (coordsPos?.pos !== undefined) {
        targetPos = coordsPos.pos;
      }
      isInsideTableCell = isDocPosInsideTableCell(editor.state.doc, targetPos);
    }
  } else {
    isInsideTableCell = isDocPosInsideTableCell(editor.state.doc, targetPos);
  }

  return { targetPos, isInsideTableCell };
}
