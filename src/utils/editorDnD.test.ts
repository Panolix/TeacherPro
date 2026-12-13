import { describe, expect, it } from "vitest";
import { getMaterialDropPayload, hasMaterialDropData } from "./editorDnD";

function transfer(data: Record<string, string>): DataTransfer {
  return {
    types: Object.keys(data),
    getData: (type: string) => data[type] ?? "",
  } as unknown as DataTransfer;
}

describe("editor material drop payload", () => {
  it("ignores arbitrary plain-text drags", () => {
    const dataTransfer = transfer({ "text/plain": "some selected text" });
    expect(hasMaterialDropData(dataTransfer)).toBe(false);
    expect(getMaterialDropPayload(dataTransfer)).toBeNull();
  });

  it("uses the structured payload when available", () => {
    const dataTransfer = transfer({
      "application/teacherpro-material": JSON.stringify({
        relativePath: "Materials/English/unit.pdf",
        itemType: "file",
      }),
      "text/plain": "Materials/English/unit.pdf",
    });
    expect(getMaterialDropPayload(dataTransfer)).toEqual({
      relativePath: "Materials/English/unit.pdf",
      itemType: "file",
    });
  });

  it("allows the text/plain fallback only with a custom type", () => {
    const dataTransfer = transfer({
      "application/teacherpro-file": "",
      "text/plain": "Materials/English/fallback.pdf",
    });
    expect(getMaterialDropPayload(dataTransfer)).toEqual({
      relativePath: "Materials/English/fallback.pdf",
      itemType: "file",
    });
  });

  it("does not treat a method drag as a material drag", () => {
    const dataTransfer = transfer({
      "application/teacherpro-method": "{}",
      "text/plain": "Materials/English/unit.pdf",
    });
    expect(hasMaterialDropData(dataTransfer)).toBe(false);
    expect(getMaterialDropPayload(dataTransfer)).toBeNull();
  });
});
