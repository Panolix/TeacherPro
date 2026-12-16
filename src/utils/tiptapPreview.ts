import type { JSONContent } from "@tiptap/react";

// Read-only HTML serializer for TipTap lesson content used by vault previews.
function sanitizeHighlightColor(value: unknown): string {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^#[0-9a-fA-F]{3,8}$/.test(trimmed)) {
      return trimmed;
    }
  }
  return "#fbbf24";
}

function sanitizeCssColor(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(trimmed)) return trimmed;
  if (/^(rgb|rgba|hsl|hsla)\(\s*[0-9.,%\s]+\)$/i.test(trimmed)) return trimmed;
  if (/^[a-zA-Z]{3,20}$/.test(trimmed)) return trimmed;
  return null;
}

function sanitizeFontSize(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return /^\d+(?:\.\d+)?(?:px|pt|em|rem|%)$/.test(trimmed) ? trimmed : null;
}

function sanitizeFontFamily(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= 100 && /^[a-zA-Z0-9 ,\-_'"\s]+$/.test(trimmed)
    ? trimmed
    : null;
}

function sanitizeTextAlign(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toLowerCase();
  return ["left", "center", "right", "justify"].includes(trimmed) ? trimmed : null;
}

function sanitizeHref(value: unknown): string {
  if (typeof value !== "string") return "#";
  const trimmed = value.trim();
  if (!trimmed) return "#";
  if (/^(https?:|mailto:|tel:|#)/i.test(trimmed) || /^\/(?!\/)/.test(trimmed)) {
    return trimmed;
  }
  return "#";
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderTipTapContent(content: JSONContent | JSONContent[] | undefined): string {
  if (!content || typeof content !== "object") return "";

  if (Array.isArray(content)) {
    return content.map(renderTipTapContent).join("");
  }

  if (content.type === "text") {
    let text = escapeHtml(content.text || "");
    if (content.marks) {
      for (const mark of content.marks) {
        if (mark.type === "bold") text = `<strong>${text}</strong>`;
        else if (mark.type === "italic") text = `<em>${text}</em>`;
        else if (mark.type === "underline") text = `<u>${text}</u>`;
        else if (mark.type === "strike") text = `<s>${text}</s>`;
        else if (mark.type === "code") text = `<code>${text}</code>`;
        else if (mark.type === "subscript") text = `<sub>${text}</sub>`;
        else if (mark.type === "superscript") text = `<sup>${text}</sup>`;
        else if (mark.type === "link") {
          const href = sanitizeHref(mark.attrs?.href);
          text = `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" style="color:var(--tp-accent,#60a5fa);text-decoration:underline;">${text}</a>`;
        } else if (mark.type === "highlight") {
          const color = sanitizeHighlightColor(mark.attrs?.color);
          text = `<mark style="background:${color};padding:2px 4px;border-radius:3px;">${text}</mark>`;
        } else if (mark.type === "textStyle") {
          const styles: string[] = [];
          const color = sanitizeCssColor(mark.attrs?.color);
          if (color) styles.push(`color:${color}`);
          const underlineColor = sanitizeCssColor(mark.attrs?.underlineColor);
          if (underlineColor) styles.push(`text-decoration-color:${underlineColor}`);
          const fontSize = sanitizeFontSize(mark.attrs?.fontSize);
          if (fontSize) styles.push(`font-size:${fontSize}`);
          const fontFamily = sanitizeFontFamily(mark.attrs?.fontFamily);
          if (fontFamily) styles.push(`font-family:${escapeHtml(fontFamily)}`);
          if (styles.length > 0) {
            text = `<span style="${styles.join(";")};">${text}</span>`;
          }
        }
      }
    }
    return text;
  }

  const attrs = content.attrs || {};
  const textAlign = sanitizeTextAlign(attrs.textAlign);
  const alignStyle = textAlign ? `text-align:${textAlign};` : "";
  switch (content.type) {
    case "paragraph":
      return `<p style="margin:0.5em 0;${alignStyle}">${renderTipTapContent(content.content)}</p>`;
    case "heading": {
      const rawLevel = Number(attrs.level);
      const level = Number.isInteger(rawLevel) && rawLevel >= 1 && rawLevel <= 6 ? rawLevel : 1;
      const sizes = ["1.75em", "1.5em", "1.25em", "1.1em", "1em", "0.9em"];
      return `<h${level} style="margin:0.75em 0 0.5em;font-size:${sizes[level - 1]};font-weight:600;${alignStyle}">${renderTipTapContent(content.content)}</h${level}>`;
    }
    case "bulletList":
      return `<ul style="margin:0.5em 0;padding-left:1.5em;">${renderTipTapContent(content.content)}</ul>`;
    case "orderedList":
      return `<ol style="margin:0.5em 0;padding-left:1.5em;">${renderTipTapContent(content.content)}</ol>`;
    case "listItem":
      return `<li style="margin:0.25em 0;">${renderTipTapContent(content.content)}</li>`;
    case "taskList":
      return `<ul style="list-style:none;margin:0.5em 0;padding-left:0.5em;">${renderTipTapContent(content.content)}</ul>`;
    case "taskItem": {
      const checked = attrs.checked ? "checked" : "";
      return `<li style="display:flex;align-items:flex-start;gap:0.5em;margin:0.25em 0;"><input type="checkbox" disabled ${checked} style="margin-top:0.3em;" /><div>${renderTipTapContent(content.content)}</div></li>`;
    }
    case "blockquote":
      return `<blockquote style="margin:0.5em 0;padding-left:1em;border-left:3px solid var(--tp-accent, #60a5fa);color:var(--tp-t-3,#9ca3af);">${renderTipTapContent(content.content)}</blockquote>`;
    case "codeBlock":
      return `<pre style="margin:0.5em 0;padding:8px 10px;border-radius:6px;background:var(--tp-bg-1,#1e1e1e);border:1px solid var(--tp-b-1,#374151);overflow-x:auto;font-family:monospace;"><code>${renderTipTapContent(content.content)}</code></pre>`;
    case "horizontalRule":
      return `<hr style="margin:1em 0;border:none;border-top:1px solid var(--tp-b-1,#374151);" />`;
    case "hardBreak":
      return "<br />";
    case "table":
      return `<table style="width:100%;border-collapse:collapse;margin:0.5em 0;">${renderTipTapContent(content.content)}</table>`;
    case "tableRow":
      return `<tr>${renderTipTapContent(content.content)}</tr>`;
    case "tableCell": {
      const cellTag = attrs.header ? "th" : "td";
      const cellStyle = attrs.header
        ? "padding:8px;border:1px solid var(--tp-b-1,#374151);background:var(--tp-bg-2,#232323);font-weight:600;text-align:left;"
        : "padding:8px;border:1px solid var(--tp-b-1,#374151);";
      return `<${cellTag} style="${cellStyle}">${renderTipTapContent(content.content)}</${cellTag}>`;
    }
    case "tableHeader":
      return `<th style="padding:8px;border:1px solid var(--tp-b-1,#374151);background:var(--tp-bg-2,#232323);font-weight:600;text-align:left;">${renderTipTapContent(content.content)}</th>`;
    case "materialLink": {
      const label = attrs.fileName || attrs.filePath || "Material";
      return `<span style="display:inline-flex;align-items:center;gap:0.35em;padding:2px 6px;border:1px solid var(--tp-b-2,#374151);border-radius:6px;font-size:0.9em;">${escapeHtml(String(label))}</span>`;
    }
    default:
      return renderTipTapContent(content.content);
  }
}
