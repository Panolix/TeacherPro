import { describe, expect, it } from "vitest";
import { getMaterialDropPayload, hasMaterialDropData } from "./mindmapUtils";

function transfer(data: Record<string, string>): DataTransfer {
  return {
    types: Object.keys(data),
    getData: (type: string) => data[type] ?? "",
  } as unknown as DataTransfer;
}

describe("mindmap material drop payload", () => {
  it("does not treat arbitrary plain text as a material path", () => {
    const dataTransfer = transfer({ "text/plain": "https://example.com" });
    expect(hasMaterialDropData(dataTransfer)).toBe(false);
    expect(getMaterialDropPayload(dataTransfer)).toBeNull();
  });

  it("accepts the app's structured material payload", () => {
    const dataTransfer = transfer({
      "application/teacherpro-material": JSON.stringify({
        relativePath: "Materials/English/unit.pdf",
        itemType: "file",
      }),
      "text/plain": "Materials/English/unit.pdf",
    });
    expect(hasMaterialDropData(dataTransfer)).toBe(true);
    expect(getMaterialDropPayload(dataTransfer)).toEqual({
      relativePath: "Materials/English/unit.pdf",
      itemType: "file",
    });
  });

  it("uses text/plain as a fallback only when a custom type is present", () => {
    const dataTransfer = transfer({
      "application/teacherpro-file": "",
      "text/plain": "Materials/English/fallback.pdf",
    });
    expect(getMaterialDropPayload(dataTransfer)).toEqual({
      relativePath: "Materials/English/fallback.pdf",
      itemType: "file",
    });
  });

  it("rejects folders as material drops", () => {
    const dataTransfer = transfer({
      "application/teacherpro-material": JSON.stringify({
        relativePath: "Materials/English",
        itemType: "folder",
      }),
    });
    expect(getMaterialDropPayload(dataTransfer)).toBeNull();
  });
});
