import { describe, expect, it } from "vitest";
import { renderTipTapContent } from "./tiptapPreview";

describe("renderTipTapContent", () => {
  it("renders task lists, code blocks, links, scripts, alignment, and material links", () => {
    const html = renderTipTapContent({
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: { textAlign: "center" },
          content: [
            { type: "text", text: "Link", marks: [{ type: "link", attrs: { href: "https://example.com" } }] },
            { type: "text", text: " bad", marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }] },
            { type: "text", text: "2", marks: [{ type: "superscript" }] },
            { type: "text", text: "x", marks: [{ type: "subscript" }] },
            { type: "text", text: "Colored", marks: [{ type: "textStyle", attrs: { color: "#ff0000", fontSize: "14px" } }] },
          ],
        },
        {
          type: "taskList",
          content: [
            { type: "taskItem", attrs: { checked: true }, content: [{ type: "paragraph", content: [{ type: "text", text: "Done" }] }] },
          ],
        },
        { type: "codeBlock", content: [{ type: "text", text: "const x = 1 < 2;" }] },
        { type: "paragraph", content: [{ type: "materialLink", attrs: { fileName: "Notes.pdf", filePath: "Folder/Notes.pdf" } }] },
      ],
    });

    expect(html).toContain("text-align:center;");
    expect(html).toContain('href="https://example.com"');
    expect(html).toContain('href="#"');
    expect(html).toContain("<sup>2</sup>");
    expect(html).toContain("<sub>x</sub>");
    expect(html).toContain("color:#ff0000");
    expect(html).toContain("font-size:14px");
    expect(html).toContain('type="checkbox" disabled checked');
    expect(html).toContain("<pre");
    expect(html).toContain("1 &lt; 2;");
    expect(html).toContain("Notes.pdf");
  });

  it("escapes font-family values so quotes cannot break out of the style attribute", () => {
    const html = renderTipTapContent({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "Styled",
              marks: [{ type: "textStyle", attrs: { fontFamily: "'Inter', sans-serif" } }],
            },
            {
              type: "text",
              text: "Evil",
              marks: [{ type: "textStyle", attrs: { fontFamily: 'Arial" hidden' } }],
            },
          ],
        },
      ],
    });

    expect(html).toContain("font-family:&#39;Inter&#39;, sans-serif");
    expect(html).toContain("font-family:Arial&quot; hidden");
    expect(html).not.toContain('Arial" hidden');
  });
});
