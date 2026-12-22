import type { CSSProperties } from "react";
import type { Connection, Edge, Node, NodeTypes } from "@xyflow/react";
import { MindmapNodeCard } from "./MindmapNodeCard";

export const mindmapNodeTypes = { default: MindmapNodeCard } satisfies NodeTypes;

/**
 * True only when the exact same connection already exists. Edges between the
 * same node pair at different handles are allowed (multiple attachment points),
 * while exact duplicates and the same physical connection in reverse are not.
 */
export function isDuplicateMindmapConnection(
  edges: Edge[],
  connection: Pick<Connection, "source" | "target" | "sourceHandle" | "targetHandle">,
): boolean {
  const sourceHandle = connection.sourceHandle ?? null;
  const targetHandle = connection.targetHandle ?? null;
  return edges.some((edge) => {
    const edgeSourceHandle = edge.sourceHandle ?? null;
    const edgeTargetHandle = edge.targetHandle ?? null;
    const sameDirection =
      edge.source === connection.source &&
      edge.target === connection.target &&
      edgeSourceHandle === sourceHandle &&
      edgeTargetHandle === targetHandle;
    const reverseDirection =
      edge.source === connection.target &&
      edge.target === connection.source &&
      edgeSourceHandle === targetHandle &&
      edgeTargetHandle === sourceHandle;
    return sameDirection || reverseDirection;
  });
}

export interface MindmapClipboard {
  nodes: Node[];
  edges: Edge[];
}

function cloneSerializable<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Snapshot selected mindmap nodes plus the edges connecting them. When
 * `nodeIds` is provided it overrides the React Flow `selected` flags (used by
 * node context-menu actions on an explicit target node).
 */
export function createMindmapClipboard(
  nodes: Node[],
  edges: Edge[],
  options?: { nodeIds?: Iterable<string> },
): MindmapClipboard | null {
  const explicitIds = options?.nodeIds ? new Set(options.nodeIds) : null;
  const selectedNodes = nodes.filter((node) =>
    explicitIds ? explicitIds.has(node.id) : node.selected,
  );
  if (selectedNodes.length === 0) {
    return null;
  }
  const ids = new Set(selectedNodes.map((node) => node.id));
  const selectedEdges = edges.filter(
    (edge) => ids.has(edge.source) && ids.has(edge.target),
  );
  return cloneSerializable({
    nodes: selectedNodes.map((node) => ({ ...node, selected: false })),
    edges: selectedEdges.map((edge) => ({ ...edge, selected: false })),
  });
}

/** Create fresh-id copies of clipboard nodes/edges shifted by `offset`. */
export function instantiateMindmapClipboard(
  clipboard: MindmapClipboard,
  options: { offset?: number; createId?: () => string } = {},
): MindmapClipboard {
  const offset = options.offset ?? 32;
  const createId =
    options.createId ??
    (() => `node-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const idMap = new Map<string, string>();
  const nodes = clipboard.nodes.map((sourceNode) => {
    const id = createId();
    idMap.set(sourceNode.id, id);
    const node = cloneSerializable(sourceNode);
    return {
      ...node,
      id,
      position: {
        x: node.position.x + offset,
        y: node.position.y + offset,
      },
      selected: true,
    };
  });
  const edges = clipboard.edges.flatMap((sourceEdge) => {
    const source = idMap.get(sourceEdge.source);
    const target = idMap.get(sourceEdge.target);
    if (!source || !target) {
      return [];
    }
    const edge = cloneSerializable(sourceEdge);
    return [
      {
        ...edge,
        id: createId(),
        source,
        target,
        selected: false,
      },
    ];
  });
  return { nodes, edges };
}

export type ContextTarget =
  | { kind: "pane"; position: { x: number; y: number } }
  | { kind: "node"; nodeId: string; position: { x: number; y: number } }
  | { kind: "edge"; edgeId: string };

export interface ContextMenuState {
  x: number;
  y: number;
  target: ContextTarget;
}

export interface NodeColorPreset {
  id: string;
  label: string;
  style: Record<string, string>;
}

export interface MaterialDropPayload {
  relativePath: string;
  itemType: "file" | "folder";
}

export type MaterialPreviewKind = "pdf" | "image" | "text" | "error";

export interface MaterialPreviewState {
  title: string;
  kind: MaterialPreviewKind;
  src?: string;
  text?: string;
  message?: string;
  blobUrl?: string;
}

export function normalizeHexColor(value: unknown, fallback: string): string {
  if (typeof value !== "string") {
    return fallback;
  }

  const trimmed = value.trim();
  const shortHex = trimmed.match(/^#([0-9a-fA-F]{3})$/);
  if (shortHex) {
    const [r, g, b] = shortHex[1].split("");
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }

  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return trimmed.toLowerCase();
  }

  return fallback;
}

function clampColorChannel(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function shiftHexColor(hexColor: string, offset: number): string {
  const normalized = normalizeHexColor(hexColor, "#2d2d2d");
  const r = clampColorChannel(Number.parseInt(normalized.slice(1, 3), 16) + offset);
  const g = clampColorChannel(Number.parseInt(normalized.slice(3, 5), 16) + offset);
  const b = clampColorChannel(Number.parseInt(normalized.slice(5, 7), 16) + offset);
  return `#${[r, g, b].map((chunk) => chunk.toString(16).padStart(2, "0")).join("")}`;
}

export function getReadableTextColor(hexColor: string): string {
  const normalized = normalizeHexColor(hexColor, "#2d2d2d");
  const r = Number.parseInt(normalized.slice(1, 3), 16);
  const g = Number.parseInt(normalized.slice(3, 5), 16);
  const b = Number.parseInt(normalized.slice(5, 7), 16);
  const brightness = (r * 299 + g * 587 + b * 114) / 1000;
  return brightness >= 160 ? "#111827" : "#ffffff";
}

export function buildNodeColorStyle(backgroundColor: string): Record<string, string> {
  const normalizedBackground = normalizeHexColor(backgroundColor, "#2d2d2d");
  const textColor = getReadableTextColor(normalizedBackground);
  const borderOffset = textColor === "#ffffff" ? -26 : -16;

  return {
    background: normalizedBackground,
    color: textColor,
    border: `1px solid ${shiftHexColor(normalizedBackground, borderOffset)}`,
  };
}

export const NODE_STYLE = {
  background: "#2d2d2d",
  color: "#e5e5e5",
  border: "1px solid #444",
  borderRadius: "8px",
  padding: "10px 20px",
  fontSize: "13px",
};

export const MATERIAL_NODE_STYLE = {
  background: "#f8fafc",
  color: "#111827",
  border: "1px solid #94a3b8",
  borderRadius: "8px",
  padding: "10px 14px",
  fontSize: "13px",
  width: "220px",
  maxWidth: "240px",
  whiteSpace: "normal",
  wordBreak: "break-word" as const,
};

export const NODE_COLOR_PRESETS: NodeColorPreset[] = [
  { id: "slate", label: "Slate", style: buildNodeColorStyle("#2d2d2d") },
  { id: "blue", label: "Blue", style: buildNodeColorStyle("#2d86a5") },
  { id: "emerald", label: "Emerald", style: buildNodeColorStyle("#059669") },
  { id: "amber", label: "Amber", style: buildNodeColorStyle("#d97706") },
  { id: "rose", label: "Rose", style: buildNodeColorStyle("#e11d48") },
  { id: "violet", label: "Violet", style: buildNodeColorStyle("#7c3aed") },
  { id: "teal", label: "Teal", style: buildNodeColorStyle("#0f766e") },
  { id: "indigo", label: "Indigo", style: buildNodeColorStyle("#4338ca") },
  { id: "sky", label: "Sky", style: buildNodeColorStyle("#0ea5e9") },
  { id: "lime", label: "Lime", style: buildNodeColorStyle("#65a30d") },
  { id: "coral", label: "Coral", style: buildNodeColorStyle("#f97316") },
  { id: "light", label: "Light", style: buildNodeColorStyle("#f8fafc") },
];

export type NodeShapeId = "rounded" | "pill" | "square" | "oval";

export interface NodeShapePreset {
  id: NodeShapeId;
  style: CSSProperties;
}

const NODE_SHAPE_STYLE_KEYS = [
  "borderRadius",
  "padding",
  "minWidth",
  "minHeight",
  "display",
  "alignItems",
  "justifyContent",
] as const;

export const NODE_SHAPE_PRESETS: NodeShapePreset[] = [
  { id: "rounded", style: { borderRadius: "8px", padding: "10px 20px" } },
  { id: "pill", style: { borderRadius: "999px", padding: "10px 24px" } },
  { id: "square", style: { borderRadius: "2px", padding: "10px 20px" } },
  {
    id: "oval",
    style: {
      borderRadius: "50%",
      padding: "22px 34px",
      minWidth: "150px",
      minHeight: "84px",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
    },
  },
];

export function normalizeNodeShape(value: unknown): NodeShapeId {
  return NODE_SHAPE_PRESETS.some((preset) => preset.id === value)
    ? (value as NodeShapeId)
    : "rounded";
}

export function buildNodeShapeStyle(shape: unknown): CSSProperties {
  const id = normalizeNodeShape(shape);
  return { ...(NODE_SHAPE_PRESETS.find((preset) => preset.id === id)?.style ?? {}) };
}

/** Apply a node shape while keeping colour/border properties intact. */
export function applyNodeShapeStyle(
  style: CSSProperties | undefined,
  shape: unknown,
): CSSProperties {
  const next: CSSProperties = { ...(style ?? {}) };
  for (const key of NODE_SHAPE_STYLE_KEYS) {
    delete next[key];
  }
  return { ...next, ...buildNodeShapeStyle(shape) };
}

export const DEFAULT_EDGE_COLOR = "#666666";
export const DEFAULT_EDGE_STROKE_WIDTH = 1.5;

export interface EdgeColorPreset {
  id: string;
  color: string;
}

/**
 * Mirrors the node colour selector exactly (same swatches, order and labels).
 * The neutral "slate" slot maps to the normal grey default for lines.
 */
export const EDGE_COLOR_PRESETS: EdgeColorPreset[] = NODE_COLOR_PRESETS.map((preset) => ({
  id: preset.id,
  color: preset.id === "slate" ? DEFAULT_EDGE_COLOR : preset.style.background.toLowerCase(),
}));

export type EdgeColorScope = "line" | "fromNode";

export function getEdgeColor(edge: Edge | undefined | null): string {
  if (!edge) {
    return DEFAULT_EDGE_COLOR;
  }
  return normalizeHexColor(edge.style?.stroke, DEFAULT_EDGE_COLOR);
}

function recolorEdgeMarker(marker: Edge["markerEnd"], color: string): Edge["markerEnd"] {
  if (!marker || typeof marker === "string") {
    return marker;
  }
  return { ...marker, color };
}

export function applyMindmapEdgeColor(edge: Edge, color: string): Edge {
  const normalized = normalizeHexColor(color, DEFAULT_EDGE_COLOR);
  return {
    ...edge,
    style: {
      ...(edge.style ?? {}),
      stroke: normalized,
      strokeWidth: edge.style?.strokeWidth ?? DEFAULT_EDGE_STROKE_WIDTH,
    },
    ...(edge.markerStart !== undefined
      ? { markerStart: recolorEdgeMarker(edge.markerStart, normalized) }
      : {}),
    ...(edge.markerEnd !== undefined
      ? { markerEnd: recolorEdgeMarker(edge.markerEnd, normalized) }
      : {}),
  };
}

/**
 * Resolve which edges a colour action affects. "line" touches only the
 * right-clicked edge; "fromNode" applies to every outgoing line of the same
 * source node so a whole branch can share one colour.
 */
export function getEdgeColorTargetIds(
  edges: Edge[],
  edgeId: string,
  scope: EdgeColorScope,
): string[] {
  const target = edges.find((edge) => edge.id === edgeId);
  if (!target) {
    return [];
  }
  if (scope === "fromNode") {
    return edges.filter((edge) => edge.source === target.source).map((edge) => edge.id);
  }
  return [edgeId];
}

export type EdgePathStyleId = "smooth" | "curved" | "step" | "straight";

export interface EdgePathStylePreset {
  id: EdgePathStyleId;
  edgeType: "smoothstep" | "default" | "step" | "straight";
}

export const EDGE_PATH_STYLE_PRESETS: EdgePathStylePreset[] = [
  { id: "smooth", edgeType: "smoothstep" },
  { id: "curved", edgeType: "default" },
  { id: "step", edgeType: "step" },
  { id: "straight", edgeType: "straight" },
];

export function normalizeEdgePathStyleId(edgeType: string | undefined): EdgePathStyleId {
  switch ((edgeType ?? "").toLowerCase()) {
    case "smoothstep":
      return "smooth";
    case "step":
      return "step";
    case "straight":
      return "straight";
    default:
      return "curved";
  }
}

export function edgeTypeForPathStyle(id: EdgePathStyleId): EdgePathStylePreset["edgeType"] {
  return EDGE_PATH_STYLE_PRESETS.find((preset) => preset.id === id)?.edgeType ?? "smoothstep";
}

export type EdgeDashStyleId = "solid" | "dashed" | "dotted";

export const EDGE_DASH_PRESETS: { id: EdgeDashStyleId; dasharray?: string }[] = [
  { id: "solid" },
  { id: "dashed", dasharray: "7 5" },
  { id: "dotted", dasharray: "1.5 4" },
];

export function getEdgeDashStyleId(edge: Edge | undefined | null): EdgeDashStyleId {
  const dash = edge?.style?.strokeDasharray;
  if (!dash || dash === "none") {
    return "solid";
  }
  const normalized = String(dash).replace(/\s+/g, " ").trim();
  if (normalized === "1.5 4" || normalized === "1 4") {
    return "dotted";
  }
  return "dashed";
}

export function applyMindmapEdgeDash(edge: Edge, dashId: EdgeDashStyleId): Edge {
  const nextStyle: CSSProperties = { ...(edge.style ?? {}) };
  delete nextStyle.strokeDasharray;
  delete nextStyle.strokeLinecap;
  if (dashId === "dashed") {
    nextStyle.strokeDasharray = "7 5";
  } else if (dashId === "dotted") {
    nextStyle.strokeDasharray = "1.5 4";
    nextStyle.strokeLinecap = "round";
  }
  return { ...edge, style: nextStyle };
}

export type EdgeArrowMode = "none" | "end" | "both";

export function getEdgeArrowMode(edge: Edge | undefined | null): EdgeArrowMode {
  if (!edge) {
    return "none";
  }
  if (edge.markerStart && edge.markerEnd) {
    return "both";
  }
  return edge.markerEnd ? "end" : "none";
}

function buildArrowMarker(color: string): NonNullable<Edge["markerEnd"]> {
  return {
    type: "arrowclosed",
    color,
    width: 16,
    height: 16,
  };
}

export function applyMindmapEdgeArrows(edge: Edge, mode: EdgeArrowMode): Edge {
  const color = getEdgeColor(edge);
  const next: Edge = { ...edge };
  delete next.markerStart;
  delete next.markerEnd;
  if (mode === "end" || mode === "both") {
    next.markerEnd = buildArrowMarker(color);
  }
  if (mode === "both") {
    next.markerStart = buildArrowMarker(color);
  }
  return next;
}

export function getNodeLabel(node: Node, fallbackLabel = "New Idea"): string {
  const label = node.data?.label;
  return typeof label === "string" ? label : fallbackLabel;
}

function hasTransferType(dataTransfer: DataTransfer, type: string): boolean {
  return Array.from(dataTransfer.types || []).includes(type);
}

export function hasMaterialDropData(dataTransfer: DataTransfer): boolean {
  // Only accept the app's own MIME types. Plain `text/plain` is also set by
  // every browser text drag; treating it as a Material path created bogus
  // mindmap nodes. WKWebView may strip custom types — internal drags still
  // work because callers fall back to the persisted draggedMaterial state.
  return (
    hasTransferType(dataTransfer, "application/teacherpro-material") ||
    hasTransferType(dataTransfer, "application/teacherpro-file")
  );
}

export function getMaterialDropPayload(dataTransfer: DataTransfer): MaterialDropPayload | null {
  const structuredPayload = dataTransfer.getData("application/teacherpro-material");
  let relativePath = "";
  let itemType: "file" | "folder" = "file";

  if (structuredPayload) {
    try {
      const parsed = JSON.parse(structuredPayload) as {
        relativePath?: string;
        isDirectory?: boolean;
        itemType?: "file" | "folder";
      };
      relativePath = parsed.relativePath || "";
      itemType =
        parsed.isDirectory || parsed.itemType === "folder" ? "folder" : "file";
    } catch {
      relativePath = "";
    }
  }

  if (!relativePath) {
    relativePath = dataTransfer.getData("application/teacherpro-file");
  }

  // Keep the text/plain fallback only for a drag that carries one of our
  // custom types; otherwise arbitrary dragged text becomes a material path.
  if (!relativePath && hasMaterialDropData(dataTransfer)) {
    relativePath = dataTransfer.getData("text/plain");
  }

  if (!relativePath || itemType === "folder") {
    return null;
  }

  return { relativePath, itemType };
}

export function getMaterialMetaFromNode(
  node: Node | undefined,
): { relativePath: string; itemType: "file" | "folder" } | null {
  if (!node || !node.data) {
    return null;
  }

  const relativePath = typeof node.data.materialPath === "string" ? node.data.materialPath : "";
  if (!relativePath) {
    return null;
  }

  const itemType = node.data.materialItemType === "folder" ? "folder" : "file";
  return { relativePath, itemType };
}

export function findAvailablePosition(
  preferred: { x: number; y: number } | undefined,
  existingNodes: Node[],
): { x: number; y: number } {
  const fallbackBase = {
    x: 250 + existingNodes.length * 25,
    y: 150 + existingNodes.length * 20,
  };
  const base = preferred ?? fallbackBase;

  const overlaps = (candidate: { x: number; y: number }) =>
    existingNodes.some(
      (node) =>
        Math.abs(node.position.x - candidate.x) < 140 &&
        Math.abs(node.position.y - candidate.y) < 90,
    );

  if (!overlaps(base)) {
    return base;
  }

  for (let ring = 1; ring <= 8; ring += 1) {
    for (let i = 0; i < 8; i += 1) {
      const angle = (Math.PI / 4) * i;
      const candidate = {
        x: base.x + Math.cos(angle) * ring * 180,
        y: base.y + Math.sin(angle) * ring * 120,
      };

      if (!overlaps(candidate)) {
        return candidate;
      }
    }
  }

  return {
    x: base.x + 180,
    y: base.y + 120,
  };
}
