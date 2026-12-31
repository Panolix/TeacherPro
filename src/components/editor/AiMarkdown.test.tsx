// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AiMarkdown } from "./AiMarkdown";

describe("AiMarkdown", () => {
  it("does not decode HTML entities inside fenced or inline code", () => {
    const html = renderToStaticMarkup(
      <AiMarkdown text={"Use `&lt;div&gt;` here\n\n```html\n<div>&amp;</div>\n```"} />,
    );
    expect(html).toContain("&amp;lt;div&amp;gt;");
    expect(html).toContain("&lt;div&gt;&amp;amp;&lt;/div&gt;");
  });

  it("decodes benign entities in prose", () => {
    const html = renderToStaticMarkup(<AiMarkdown text={"A &rarr; B and **bold &amp; true**"} />);
    expect(html).toContain("A → B");
    expect(html).toContain("<strong>bold &amp; true</strong>");
  });

  it("keeps German Gendersternchen literal instead of italicizing across them", () => {
    const html = renderToStaticMarkup(
      <AiMarkdown text={"Schüler*innen und Lehrer*innen arbeiten zusammen."} />,
    );
    expect(html).toContain("Schüler*innen und Lehrer*innen");
    expect(html).not.toContain("<em>");
  });

  it("still renders single-asterisk italics", () => {
    const html = renderToStaticMarkup(<AiMarkdown text={"Das ist *wichtig* und so."} />);
    expect(html).toContain("<em>wichtig</em>");
  });
});
