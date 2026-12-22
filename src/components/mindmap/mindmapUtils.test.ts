import { describe, expect, it } from "vitest";
import type { Edge } from "@xyflow/react";
import {
  applyMindmapEdgeArrows,
  applyMindmapEdgeColor,
  applyMindmapEdgeDash,
  applyNodeShapeStyle,
  createMindmapClipboard,
  DEFAULT_EDGE_COLOR,
  EDGE_COLOR_PRESETS,
  edgeTypeForPathStyle,
  NODE_COLOR_PRESETS,
  getEdgeArrowMode,
  getEdgeColor,
  getEdgeColorTargetIds,
  getEdgeDashStyleId,
  getMaterialDropPayload,
  hasMaterialDropData,
  instantiateMindmapClipboard,
  isDuplicateMindmapConnection,
  normalizeEdgePathStyleId,
  normalizeNodeShape,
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

describe("mindmap edge styling", () => {
  const edge = (id: string, source: string, target: string, sourceHandle = "right"): Edge => ({
    id,
    source,
    sourceHandle,
    target,
    targetHandle: "left",
    type: "smoothstep",
    style: { stroke: "#666", strokeWidth: 1.5 },
  });

  it("uses the normal grey as the default line colour", () => {
    expect(getEdgeColor(edge("e1", "a", "b"))).toBe(DEFAULT_EDGE_COLOR);
    expect(getEdgeColor(undefined)).toBe(DEFAULT_EDGE_COLOR);
    expect(DEFAULT_EDGE_COLOR).toBe("#666666");
  });

  it("offers the same swatches as the node colour selector, with grey as the neutral slot", () => {
    expect(EDGE_COLOR_PRESETS.map((preset) => preset.id)).toEqual(
      NODE_COLOR_PRESETS.map((preset) => preset.id),
    );
    for (const nodePreset of NODE_COLOR_PRESETS) {
      const edgePreset = EDGE_COLOR_PRESETS.find((preset) => preset.id === nodePreset.id);
      expect(edgePreset).toBeDefined();
      if (nodePreset.id === "slate") {
        expect(edgePreset?.color).toBe(DEFAULT_EDGE_COLOR);
      } else {
        expect(edgePreset?.color).toBe(nodePreset.style.background.toLowerCase());
      }
    }
  });

  it("recolours a line and keeps marker arrow colours in sync", () => {
    const withArrow = applyMindmapEdgeArrows(edge("e1", "a", "b"), "end");
    const recoloured = applyMindmapEdgeColor(withArrow, "#059669");
    expect(recoloured.style?.stroke).toBe("#059669");
    expect(recoloured.style?.strokeWidth).toBe(1.5);
    expect(recoloured.markerEnd).toMatchObject({ color: "#059669" });
  });

  it("scopes a colour change to one line or all outgoing lines from the same node", () => {
    const edges = [
      edge("a-right-b", "a", "b", "right"),
      edge("a-bottom-c", "a", "c", "bottom"),
      edge("d-right-a", "d", "a", "right"),
    ];
    expect(getEdgeColorTargetIds(edges, "a-right-b", "line")).toEqual(["a-right-b"]);
    expect(getEdgeColorTargetIds(edges, "a-right-b", "fromNode")).toEqual([
      "a-right-b",
      "a-bottom-c",
    ]);
    expect(getEdgeColorTargetIds(edges, "missing", "fromNode")).toEqual([]);
  });

  it("normalises and switches line path styles", () => {
    expect(normalizeEdgePathStyleId(undefined)).toBe("curved");
    expect(normalizeEdgePathStyleId("default")).toBe("curved");
    expect(normalizeEdgePathStyleId("smoothstep")).toBe("smooth");
    expect(normalizeEdgePathStyleId("step")).toBe("step");
    expect(normalizeEdgePathStyleId("straight")).toBe("straight");
    expect(edgeTypeForPathStyle("smooth")).toBe("smoothstep");
    expect(edgeTypeForPathStyle("curved")).toBe("default");
    expect(edgeTypeForPathStyle("step")).toBe("step");
    expect(edgeTypeForPathStyle("straight")).toBe("straight");
  });

  it("applies solid, dashed and dotted line strokes", () => {
    const dashed = applyMindmapEdgeDash(edge("e1", "a", "b"), "dashed");
    expect(dashed.style?.strokeDasharray).toBe("7 5");
    expect(getEdgeDashStyleId(dashed)).toBe("dashed");

    const dotted = applyMindmapEdgeDash(dashed, "dotted");
    expect(dotted.style?.strokeDasharray).toBe("1.5 4");
    expect(dotted.style?.strokeLinecap).toBe("round");
    expect(getEdgeDashStyleId(dotted)).toBe("dotted");

    const solid = applyMindmapEdgeDash(dotted, "solid");
    expect(solid.style?.strokeDasharray).toBeUndefined();
    expect(solid.style?.strokeLinecap).toBeUndefined();
    expect(getEdgeDashStyleId(solid)).toBe("solid");
  });

  it("sets and clears arrow markers using the current line colour", () => {
    const coloured = applyMindmapEdgeColor(edge("e1", "a", "b"), "#d97706");
    const both = applyMindmapEdgeArrows(coloured, "both");
    expect(both.markerStart).toMatchObject({ type: "arrowclosed", color: "#d97706" });
    expect(both.markerEnd).toMatchObject({ type: "arrowclosed", color: "#d97706" });
    expect(getEdgeArrowMode(both)).toBe("both");

    const end = applyMindmapEdgeArrows(both, "end");
    expect(end.markerStart).toBeUndefined();
    expect(end.markerEnd).toBeDefined();
    expect(getEdgeArrowMode(end)).toBe("end");

    const none = applyMindmapEdgeArrows(end, "none");
    expect(none.markerStart).toBeUndefined();
    expect(none.markerEnd).toBeUndefined();
    expect(getEdgeArrowMode(none)).toBe("none");
  });
});

describe("mindmap node shapes", () => {
  it("falls back to rounded for unknown or missing shapes", () => {
    expect(normalizeNodeShape(undefined)).toBe("rounded");
    expect(normalizeNodeShape("hexagon")).toBe("rounded");
    expect(normalizeNodeShape("oval")).toBe("oval");
  });

  it("applies shape geometry without losing colour styles", () => {
    const base = { background: "#2d86a5", color: "#ffffff", border: "1px solid #1e6a83" };
    const oval = applyNodeShapeStyle(base, "oval");
    expect(oval).toMatchObject({
      background: "#2d86a5",
      color: "#ffffff",
      borderRadius: "50%",
      minWidth: "150px",
      display: "flex",
    });

    const backToRounded = applyNodeShapeStyle(oval, "rounded");
    expect(backToRounded).toMatchObject({ background: "#2d86a5", borderRadius: "8px", padding: "10px 20px" });
    expect(backToRounded.minWidth).toBeUndefined();
    expect(backToRounded.display).toBeUndefined();
  });
});
