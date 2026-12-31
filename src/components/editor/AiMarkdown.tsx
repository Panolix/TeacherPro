import { useMemo, type ReactNode } from "react";

let htmlDecoderEl: HTMLTextAreaElement | null = null;

/** Decode HTML entities like &rightarrow; to their actual characters. */
function decodeHtmlEntities(text: string): string {
  if (typeof document === "undefined") return text;
  if (!htmlDecoderEl) {
    htmlDecoderEl = document.createElement("textarea");
  }
  htmlDecoderEl.innerHTML = text;
  return htmlDecoderEl.value;
}

// Render inline spans: **bold**, *italic*, `code`. Entity decoding is applied
// only to prose segments; inline/fenced code must stay byte-for-byte intact so
// snippets discussing HTML entities (e.g. `&lt;div&gt;`) are not corrupted.
function renderInline(line: string, baseKey: string): ReactNode[] {
  const tokens: ReactNode[] = [];
  // Italic delimiters must not split words: German Gendersternchen like
  // "Schüler*innen" keep the literal star instead of starting emphasis.
  const pattern = /(\*\*(.+?)\*\*|(?<![\p{L}\p{N}*])\*(?!\s|\*)(.+?)(?<![\s*])\*(?![\p{L}\p{N}*])|`([^`]+)`)/gu;
  let last = 0;
  let match: RegExpExecArray | null;
  let k = 0;
  while ((match = pattern.exec(line)) !== null) {
    if (match.index > last) {
      tokens.push(decodeHtmlEntities(line.slice(last, match.index)));
    }
    if (match[2] !== undefined) {
      tokens.push(<strong key={`${baseKey}-b${k++}`}>{decodeHtmlEntities(match[2])}</strong>);
    } else if (match[3] !== undefined) {
      tokens.push(<em key={`${baseKey}-i${k++}`}>{decodeHtmlEntities(match[3])}</em>);
    } else if (match[4] !== undefined) {
      tokens.push(
        <code key={`${baseKey}-c${k++}`} className="rounded bg-black/20 px-1 font-mono text-[13px]">
          {match[4]}
        </code>,
      );
    }
    last = match.index + match[0].length;
  }
  if (last < line.length) tokens.push(decodeHtmlEntities(line.slice(last)));
  return tokens;
}

export function AiMarkdown({ text }: { text: string }) {
  const blocks = useMemo(() => {
    // Group lines into block-level nodes
    const lines = text.split("\n");
    const rendered: ReactNode[] = [];
    let i = 0;
    while (i < lines.length) {
      const raw = lines[i];
      const trimmed = raw.trim();

      // Blank line — skip, acts as paragraph separator
      if (!trimmed) { i++; continue; }

      // Fenced code block ```...```
      if (trimmed.startsWith("```")) {
        const startIdx = i;
        i++;
        const codeLines: string[] = [];
        while (i < lines.length && !lines[i].trim().startsWith("```")) {
          codeLines.push(lines[i]);
          i++;
        }
        if (i < lines.length && lines[i].trim().startsWith("```")) {
          i++;
        }
        rendered.push(
          <pre
            key={`code-${startIdx}`}
            className="my-1 overflow-x-auto rounded-[var(--tp-radius-control)] bg-black/30 p-2.5 font-mono text-[13px] leading-relaxed"
          >
            <code>{codeLines.join("\n")}</code>
          </pre>,
        );
        continue;
      }

      // Heading  # / ## / ###
      const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
      if (headingMatch) {
        const level = headingMatch[1].length;
        const cls = level === 1
          ? "font-bold text-[14px] mt-2 mb-0.5 text-[var(--tp-t-1)]"
          : level === 2
            ? "font-semibold text-[13px] mt-1.5 mb-0.5 text-[var(--tp-t-1)]"
            : "font-semibold text-[13px] mt-1 mb-0.5 text-[var(--tp-t-1)]";
        rendered.push(<div key={i} className={cls}>{renderInline(headingMatch[2], String(i))}</div>);
        i++; continue;
      }

      // Bullet list — collect consecutive bullet lines
      if (/^[-*+]\s+/.test(trimmed)) {
        const items: ReactNode[] = [];
        while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
          const itemText = lines[i].trim().replace(/^[-*+]\s+/, "");
          items.push(
            <li key={i} className="ml-4 list-disc">
              {renderInline(itemText, String(i))}
            </li>,
          );
          i++;
        }
        rendered.push(<ul key={`ul-${i}`} className="my-0.5 space-y-0.5">{items}</ul>);
        continue;
      }

      // Numbered list — collect consecutive numbered lines
      if (/^\d+\.\s+/.test(trimmed)) {
        const items: ReactNode[] = [];
        while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
          const itemText = lines[i].trim().replace(/^\d+\.\s+/, "");
          items.push(
            <li key={i} className="ml-4 list-decimal">
              {renderInline(itemText, String(i))}
            </li>,
          );
          i++;
        }
        rendered.push(<ol key={`ol-${i}`} className="my-0.5 space-y-0.5">{items}</ol>);
        continue;
      }

      // Table — detect pipe-delimited rows
      if (trimmed.startsWith("|") && trimmed.endsWith("|")) {
        const rows: string[][] = [];
        while (i < lines.length && lines[i].trim().startsWith("|")) {
          const cells = lines[i].trim().split("|").slice(1, -1).map((c) => c.trim());
          // Skip separator rows like | :--- | :--- |
          if (!cells.every((c) => /^:?-{3,}:?$/.test(c.replace(/\s/g, "")))) {
            rows.push(cells);
          }
          i++;
        }
        if (rows.length > 0) {
          const tableRows: ReactNode[] = [];
          rows.forEach((row, ri) => {
            tableRows.push(
              <tr key={ri}>
                {row.map((cell, ci) => (
                  <td key={ci} className={`px-2 py-1 text-[13px] border border-[var(--tp-b-2)] ${ri === 0 ? "font-semibold bg-[var(--tp-bg-2)]" : ""}`}>
                    {renderInline(cell, `${ri}-${ci}`)}
                  </td>
                ))}
              </tr>,
            );
          });
          rendered.push(
            <div key={`tbl-${i}`} className="overflow-x-auto my-1">
              <table className="w-full border-collapse"><tbody>{tableRows}</tbody></table>
            </div>,
          );
        }
        continue;
      }

      // Regular paragraph
      rendered.push(
        <p key={i} className="leading-relaxed">
          {renderInline(trimmed, String(i))}
        </p>,
      );
      i++;
    }
    return rendered;
  }, [text]);

  return <div className="space-y-1 text-[13px]">{blocks}</div>;
}
