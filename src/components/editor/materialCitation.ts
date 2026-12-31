import type { Editor as TipTapEditor } from "@tiptap/react";
import { formatSectionLabel, type RagCitation } from "./aiChatHelpers";

/**
 * Format a citation strictly as a compact material reference (book/doc, page,
 * short exercise/section label) — never pasting full exercise text.
 */
export function formatMaterialCitation(
  citation: RagCitation,
  language: "en" | "de",
): string {
  const pagePrefix = language === "de" ? "S." : "p.";
  const pageValue = citation.printed_page?.trim() || String(citation.page);
  const parts: string[] = [citation.source.trim()];
  if (pageValue) {
    parts.push(`${pagePrefix} ${pageValue}`);
  }
  let base = parts.join(", ");

  const label = citation.section_label
    ?.split("·")
    .map((segment) => segment.trim())
    .filter((segment) => segment && !/^(?:ai-rescued|ki-gerettet)$/i.test(segment))
    .slice(0, 2)
    .join(" · ");
  if (label) {
    base = `${base} — ${formatSectionLabel(label, language)}`;
  }
  return base;
}

const MATERIAL_HEADER_RE = /\b(material(?:ien)?|medien|media|unterlagen|resources?|sources?|quellen?)\b/i;

/**
 * Insert a concise material reference into the lesson plan table's Material /
 * Media column (matching the active row, or the last data row if cursor is
 * outside the table). Falls back to inserting at cursor when no table exists.
 */
export function insertMaterialCitationIntoEditor(
  editor: TipTapEditor,
  text: string,
): { ok: boolean; target: "material-cell" | "last-cell" | "cursor" } {
  const cleanText = text.trim();
  if (!cleanText || editor.isDestroyed) {
    return { ok: false, target: "cursor" };
  }

  const { state } = editor;
  let tablePos: number | null = null;
  let tableNode: typeof state.doc.firstChild = null;
  let activeRowIndex = -1;

  // Prefer the table containing the current selection; otherwise pick the first table.
  state.doc.descendants((node, pos) => {
    if (node.type.name === "table") {
      const end = pos + node.nodeSize;
      if (state.selection.from >= pos && state.selection.from <= end) {
        tablePos = pos;
        tableNode = node;
        return false;
      }
      if (tablePos === null) {
        tablePos = pos;
        tableNode = node;
      }
    }
    return true;
  });

  if (tablePos !== null && tableNode !== null) {
    const tbl = tableNode as NonNullable<typeof state.doc.firstChild>;
    let materialCol = -1;
    let lastColCount = 0;

    // Inspect header row (row 0) for Material / Medien column.
    if (tbl.childCount > 0) {
      const headerRow = tbl.child(0);
      lastColCount = headerRow.childCount;
      for (let c = 0; c < headerRow.childCount; c++) {
        const cellText = headerRow.child(c).textContent.trim();
        if (MATERIAL_HEADER_RE.test(cellText)) {
          materialCol = c;
          break;
        }
      }
    }

    // Locate the active body row if selection sits inside this table.
    let rowOffset = tablePos + 1;
    for (let r = 0; r < tbl.childCount; r++) {
      const row = tbl.child(r);
      const rowEnd = rowOffset + row.nodeSize;
      if (r >= 1 && state.selection.from >= rowOffset && state.selection.from <= rowEnd) {
        activeRowIndex = r;
        break;
      }
      rowOffset = rowEnd;
    }

    const targetRowIndex =
      activeRowIndex >= 1
        ? activeRowIndex
        : tbl.childCount > 1
          ? tbl.childCount - 1
          : -1;

    if (targetRowIndex >= 1) {
      const targetCol = materialCol >= 0 ? materialCol : Math.max(0, lastColCount - 1);
      let curOffset = tablePos + 1;
      for (let r = 0; r < targetRowIndex; r++) {
        curOffset += tbl.child(r).nodeSize;
      }
      const targetRow = tbl.child(targetRowIndex);
      if (targetCol < targetRow.childCount) {
        let cellPos = curOffset + 1;
        for (let c = 0; c < targetCol; c++) {
          cellPos += targetRow.child(c).nodeSize;
        }
        const cell = targetRow.child(targetCol);
        const existing = cell.textContent.trim();
        const ok = existing
          ? editor
              .chain()
              .focus()
              .insertContentAt(cellPos + cell.nodeSize - 1, {
                type: "paragraph",
                content: [{ type: "text", text: cleanText }],
              })
              .run()
          : editor
              .chain()
              .focus()
              .insertContentAt(cellPos + cell.nodeSize - 2, cleanText)
              .run();
        return {
          ok,
          target: materialCol >= 0 ? "material-cell" : "last-cell",
        };
      }
    }
  }

  const ok = editor.chain().focus().insertContent(cleanText).run();
  return { ok, target: "cursor" };
}
