import { describe, expect, it } from "vitest";
import {
  getMaterialDropPayload,
  hasMaterialDropData,
  isDuplicateMindmapConnection,
} from "./mindmapUtils";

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

describe("mindmap connections", () => {
  const edge = (source: string, sourceHandle: string, target: string, targetHandle: string) =>
    ({ id: `${source}-${sourceHandle}-${target}-${targetHandle}`, source, sourceHandle, target, targetHandle });

  it("allows multiple connections between the same pair at different handles", () => {
    const edges = [edge("a", "right", "b", "left")];
    expect(
      isDuplicateMindmapConnection(edges, {
        source: "a",
        sourceHandle: "bottom-right",
        target: "b",
        targetHandle: "top-left",
      }),
    ).toBe(false);
    expect(
      isDuplicateMindmapConnection(edges, {
        source: "b",
        sourceHandle: "right",
        target: "a",
        targetHandle: "left",
      }),
    ).toBe(false);
  });

  it("rejects exact duplicate and reversed versions of the same connection", () => {
    const edges = [edge("a", "right", "b", "left")];
    expect(
      isDuplicateMindmapConnection(edges, {
        source: "a",
        sourceHandle: "right",
        target: "b",
        targetHandle: "left",
      }),
    ).toBe(true);
    expect(
      isDuplicateMindmapConnection(edges, {
        source: "b",
        sourceHandle: "left",
        target: "a",
        targetHandle: "right",
      }),
    ).toBe(true);
  });
});
