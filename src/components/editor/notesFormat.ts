export interface NoteReminder {
  id: string;
  tag: "prep" | "student" | "followup";
  text: string;
  pinned: boolean;
  done: boolean;
}

export interface ParsedNotesPayload {
  html: string;
  reminders: NoteReminder[];
}

const HEADER_PREFIX = "<!--TP_NOTES_V1:";
const HEADER_SUFFIX = "-->\n";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function inlineMdToHtml(text: string): string {
  return escapeHtml(text)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(
      /(?<![\p{L}\p{N}*])\*(?!\s|\*)(.+?)(?<![\s*])\*(?![\p{L}\p{N}*])/gu,
      "<em>$1</em>",
    )
    .replace(/`([^`]+)`/g, "<code>$1</code>");
}

/**
 * Convert legacy plain-text or Markdown notes into clean TipTap HTML so
 * existing lessons open seamlessly inside the live WYSIWYG Notes editor.
 */
export function plainNotesToHtml(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";

  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let inUl = false;
  let inOl = false;
  let inTasks = false;

  const closeLists = () => {
    if (inUl) {
      out.push("</ul>");
      inUl = false;
    }
    if (inOl) {
      out.push("</ol>");
      inOl = false;
    }
    if (inTasks) {
      out.push("</ul>");
      inTasks = false;
    }
  };

  for (const line of lines) {
    const task = line.match(/^\s*[-*]\s+\[([ xX])\]\s+(.*)$/);
    if (task) {
      if (inUl || inOl) closeLists();
      if (!inTasks) {
        out.push('<ul data-type="taskList">');
        inTasks = true;
      }
      const checked = task[1].toLowerCase() === "x" ? "true" : "false";
      out.push(
        `<li data-type="taskItem" data-checked="${checked}"><p>${inlineMdToHtml(task[2])}</p></li>`,
      );
      continue;
    }

    const bullet = line.match(/^\s*[-*]\s+(.*)$/);
    if (bullet) {
      if (inOl || inTasks) closeLists();
      if (!inUl) {
        out.push("<ul>");
        inUl = true;
      }
      out.push(`<li><p>${inlineMdToHtml(bullet[1])}</p></li>`);
      continue;
    }

    const ordered = line.match(/^\s*\d+\.\s+(.*)$/);
    if (ordered) {
      if (inUl || inTasks) closeLists();
      if (!inOl) {
        out.push("<ol>");
        inOl = true;
      }
      out.push(`<li><p>${inlineMdToHtml(ordered[1])}</p></li>`);
      continue;
    }

    closeLists();

    if (/^\s*---+\s*$/.test(line)) {
      out.push("<hr>");
      continue;
    }

    const h1 = line.match(/^#\s+(.*)$/);
    if (h1) {
      out.push(`<h1>${inlineMdToHtml(h1[1])}</h1>`);
      continue;
    }
    const h2 = line.match(/^##\s+(.*)$/);
    if (h2) {
      out.push(`<h2>${inlineMdToHtml(h2[1])}</h2>`);
      continue;
    }
    const h3 = line.match(/^###\s+(.*)$/);
    if (h3) {
      out.push(`<h3>${inlineMdToHtml(h3[1])}</h3>`);
      continue;
    }

    if (!line.trim()) {
      out.push("<p></p>");
      continue;
    }
    out.push(`<p>${inlineMdToHtml(line)}</p>`);
  }

  closeLists();
  return out.join("");
}

/** Parse persisted `lesson.notes` (either TP_NOTES_V1 or legacy plain text/Markdown). */
export function parseLessonNotes(raw: string | null | undefined): ParsedNotesPayload {
  const input = raw ?? "";
  if (input.startsWith(HEADER_PREFIX)) {
    const endIdx = input.indexOf(HEADER_SUFFIX, HEADER_PREFIX.length);
    if (endIdx !== -1) {
      const jsonStr = input.slice(HEADER_PREFIX.length, endIdx);
      const html = input.slice(endIdx + HEADER_SUFFIX.length);
      try {
        const meta = JSON.parse(jsonStr) as { reminders?: unknown };
        const reminders = Array.isArray(meta.reminders)
          ? meta.reminders.filter(
              (r): r is NoteReminder =>
                Boolean(r) &&
                typeof r === "object" &&
                typeof (r as NoteReminder).id === "string" &&
                typeof (r as NoteReminder).text === "string",
            )
          : [];
        return { html, reminders };
      } catch {
        return { html: plainNotesToHtml(html), reminders: [] };
      }
    }
  }
  return { html: plainNotesToHtml(input), reminders: [] };
}

/** Serialize rich HTML + pinned reminders back into the existing `lesson.notes` string. */
export function serializeLessonNotes(payload: ParsedNotesPayload): string {
  const emptyHtml =
    !payload.html ||
    payload.html.replace(/<p><\/p>/g, "").replace(/<br\s*\/?>/g, "").trim() === "";
  if (emptyHtml && payload.reminders.length === 0) {
    return "";
  }
  return `${HEADER_PREFIX}${JSON.stringify({ reminders: payload.reminders })}${HEADER_SUFFIX}${payload.html}`;
}
