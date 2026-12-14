import { describe, expect, it } from "vitest";
import {
  createMindmapClipboard,
  getMaterialDropPayload,
  hasMaterialDropData,
  instantiateMindmapClipboard,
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

describe("mindmap node clipboard", () => {
  const node = (id: string, x: number, y: number, selected = false) => ({
    id,
    position: { x, y },
    data: { label: id },
    selected,
  });
  const edge = (id: string, source: string, target: string) => ({
    id,
    source,
    target,
  });

  it("copies selected nodes and only edges internal to the selection", () => {
    const nodes = [
      node("a", 10, 20, true),
      node("b", 100, 200, true),
      node("c", 300, 400, false),
    ];
    const edges = [edge("e1", "a", "b"), edge("e2", "b", "c"), edge("e3", "a", "c")];
    const clipboard = createMindmapClipboard(nodes, edges);
    expect(clipboard?.nodes.map((n) => n.id)).toEqual(["a", "b"]);
    expect(clipboard?.edges.map((e) => e.id)).toEqual(["e1"]);
    expect(createMindmapClipboard([node("c", 0, 0, false)], edges)).toBeNull();
  });

  it("uses explicit node ids for context-menu copy/cut", () => {
    const nodes = [node("a", 0, 0, false), node("b", 10, 10, true)];
    const clipboard = createMindmapClipboard(nodes, [], { nodeIds: ["a"] });
    expect(clipboard?.nodes.map((n) => n.id)).toEqual(["a"]);
  });

  it("instantiates fresh ids, offsets positions, selects copies, and remaps internal edges", () => {
    const clipboard = {
      nodes: [
        { ...node("a", 10, 20), selected: false },
        { ...node("b", 100, 200), selected: false },
      ],
      edges: [edge("e1", "a", "b")],
    };
    let idCounter = 0;
    const pasted = instantiateMindmapClipboard(clipboard, {
      offset: 40,
      createId: () => `new-${++idCounter}`,
    });
    expect(pasted.nodes.map((n) => n.id)).toEqual(["new-1", "new-2"]);
    expect(pasted.nodes.map((n) => n.position)).toEqual([
      { x: 50, y: 60 },
      { x: 140, y: 240 },
    ]);
    expect(pasted.nodes.every((n) => n.selected)).toBe(true);
    expect(pasted.edges).toHaveLength(1);
    expect(pasted.edges[0].id).toBe("new-3");
    expect(pasted.edges[0].source).toBe("new-1");
    expect(pasted.edges[0].target).toBe("new-2");
    // Original clipboard is untouched by paste instantiation.
    expect(clipboard.nodes[0].position).toEqual({ x: 10, y: 20 });
    expect(clipboard.nodes[0].selected).toBe(false);
  });
});
