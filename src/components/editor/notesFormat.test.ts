import { describe, expect, it } from "vitest";
import { plainNotesToHtml } from "./notesFormat";

describe("notesFormat inline emphasis", () => {
  it("keeps German Gendersternchen literal", () => {
    const html = plainNotesToHtml("Schüler*innen und Lehrer*innen arbeiten zusammen.");
    expect(html).toContain("Schüler*innen und Lehrer*innen");
    expect(html).not.toContain("<em>");
  });

  it("still renders single-asterisk italics and bold", () => {
    const html = plainNotesToHtml("Das ist *wichtig* und **fett**.");
    expect(html).toContain("<em>wichtig</em>");
    expect(html).toContain("<strong>fett</strong>");
  });
});
