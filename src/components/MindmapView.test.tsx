// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore, type MindmapData } from "../store";

const flowMock = vi.hoisted(() => ({
  props: null as null | Record<string, unknown>,
}));

vi.mock("@xyflow/react", () => ({
  ReactFlow: (props: Record<string, unknown>) => {
    flowMock.props = props;
    return null;
  },
  Controls: () => null,
  Background: () => null,
  Handle: () => null,
  Position: { Left: "left", Right: "right", Top: "top", Bottom: "bottom" },
  useUpdateNodeInternals: () => () => {},
  addEdge: (edge: Record<string, unknown>, edges: Array<Record<string, unknown>>) => [
    ...edges,
    edge,
  ],
  ConnectionLineType: { SmoothStep: "smoothstep" },
  ConnectionMode: { Loose: "loose" },
}));

vi.mock("./mindmap/MindmapContextMenu", () => ({ MindmapContextMenu: () => null }));
vi.mock("./mindmap/useMindmapExport", () => ({
  useMindmapExport: () => ({
    isPdfBusy: false,
    pdfPreviewUrl: null,
    setPdfPreviewUrl: vi.fn(),
    handleExportPDF: vi.fn(),
    handlePreviewPDF: vi.fn(),
    handlePrintPDF: vi.fn(),
  }),
}));
vi.mock("./mindmap/useMindmapMaterialDrop", () => ({
  useMindmapMaterialDrop: () => ({
    handleMaterialDragOver: vi.fn(),
    handleMaterialDrop: vi.fn(),
  }),
}));
vi.mock("./mindmap/useMindmapMaterialPreview", () => ({
  useMindmapMaterialPreview: () => ({
    materialPreview: null,
    setMaterialPreviewState: vi.fn(),
    openMaterialItem: vi.fn(),
    revealMaterialItem: vi.fn(),
    previewMaterialItem: vi.fn(),
  }),
}));
vi.mock("./ui/PreviewDialog", () => ({
  FilePreviewBody: () => null,
  PreviewDialog: () => null,
}));
vi.mock("./ui/Button", () => ({
  Button: ({ children }: { children?: unknown }) => children,
}));

import { MindmapView } from "./MindmapView";
import { runCloseFlushers } from "../utils/closeFlush";
import { finishDocumentClose } from "../utils/closeFlow";

type GraphNode = MindmapData["nodes"][number];
type GraphEdge = MindmapData["edges"][number];

function graph(nodes: GraphNode[], edges: GraphEdge[] = []): MindmapData {
  return { version: 1, nodes, edges };
}

function node(id: string, x: number, y: number): GraphNode {
  return {
    id,
    position: { x, y },
    data: { label: id },
  } as GraphNode;
}

const oneNodeGraph = graph([node("root", 0, 0)]);
const twoNodeGraph = graph([node("root", 0, 0), node("child", 200, 0)]);

interface PendingSave {
  path: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  resolve: (ok: boolean) => void;
}

let root: Root;
let container: HTMLDivElement;
let pendingSaves: PendingSave[];
let diskGraph: MindmapData | null;

function cloneGraph(value: MindmapData): MindmapData {
  return JSON.parse(JSON.stringify(value)) as MindmapData;
}

function flowNodes(): GraphNode[] {
  return (flowMock.props?.nodes as GraphNode[] | undefined) ?? [];
}

function completeSave(index: number, options: { echo?: boolean; ok?: boolean } = {}) {
  const pending = pendingSaves[index];
  const ok = options.ok ?? true;
  if (ok) {
    diskGraph = graph(pending.nodes, pending.edges);
    if (options.echo !== false) {
      useAppStore.setState({
        activeMindmapContent: {
          version: 1,
          nodes: pending.nodes,
          edges: pending.edges,
        },
      });
    }
  }
  pending.resolve(ok);
}

async function resolveSave(index: number, options: { echo?: boolean; ok?: boolean } = {}) {
  await act(async () => {
    completeSave(index, options);
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function advance(ms: number) {
  await act(async () => {
    vi.advanceTimersByTime(ms);
    await Promise.resolve();
  });
}

async function mountView(initial: MindmapData) {
  diskGraph = cloneGraph(initial);
  const initialStore = useAppStore.getInitialState();
  useAppStore.setState(
    {
      ...initialStore,
      vaultPath: "/vault",
      activeFilePath: "/vault/Mindmaps/M.json",
      activeMindmapContent: cloneGraph(initial),
      draggedMaterial: null,
      pendingMaterialDrop: null,
      saveMindmapAtPath: vi.fn(
        (path: string, nodes: GraphNode[], edges: GraphEdge[]) =>
          new Promise<boolean>((resolve) => {
            pendingSaves.push({ path, nodes, edges, resolve });
          }),
      ),
    },
    true,
  );
  await act(async () => {
    root.render(<MindmapView />);
  });
}

function undo() {
  act(() => {
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true }),
    );
  });
}

function redo() {
  act(() => {
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "z",
        ctrlKey: true,
        shiftKey: true,
        bubbles: true,
      }),
    );
  });
}

function removeNodeFromFlow(id: string) {
  const onNodesChange = flowMock.props?.onNodesChange as
    | ((changes: unknown) => void)
    | undefined;
  if (!onNodesChange) throw new Error("Missing onNodesChange");
  const changes = {
    getByType: (type: string) => (type === "remove" ? [{ id }] : []),
    applyTo: (nodes: Array<{ id: string }>) => nodes.filter((item) => item.id !== id),
  };
  act(() => {
    onNodesChange(changes);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  flowMock.props = null;
  pendingSaves = [];
  diskGraph = null;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Mindmap save and undo reconciliation", () => {
  it.each(["manual", "auto"])("waits for failed %s saves before asking to discard", async (mode) => {
    await mountView(oneNodeGraph);
    act(() => { useAppStore.getState().mindmapActions?.addNode(); });
    if (mode === "auto") await advance(1800);
    else act(() => { useAppStore.getState().mindmapActions?.save(); });
    const askDiscard = vi.fn(async () => false);
    const confirm = vi.fn(async () => {});
    const closing = finishDocumentClose({ acknowledge: async () => {}, flush: runCloseFlushers, askDiscard, confirm });
    await advance(0);
    expect(pendingSaves).toHaveLength(1);
    expect(confirm).not.toHaveBeenCalled();
    await resolveSave(0, { ok: false });
    expect(await closing).toBe(false);
    expect(askDiscard).toHaveBeenCalledOnce();
    expect(confirm).not.toHaveBeenCalled();
    expect(flowNodes()).toHaveLength(2);
    const retry = runCloseFlushers();
    await resolveSave(1);
    expect((await retry).ok).toBe(true);
    expect(diskGraph?.nodes).toHaveLength(2);
  });
  it("reconciles undo to the previous graph after an in-flight explicit save", async () => {
    await mountView(oneNodeGraph);
    expect(flowNodes()).toHaveLength(1);

    act(() => {
      useAppStore.getState().mindmapActions?.addNode();
    });
    expect(flowNodes()).toHaveLength(2);

    act(() => {
      useAppStore.getState().mindmapActions?.save();
    });
    expect(pendingSaves).toHaveLength(1);
    expect(pendingSaves[0].nodes).toHaveLength(2);

    undo();
    expect(flowNodes()).toHaveLength(1);
    expect(useAppStore.getState().documentSaveState).toBe("dirty");

    // The first save still finishes and writes the two-node graph while the
    // live editor shows the undone one-node graph.
    await resolveSave(0);
    expect(diskGraph?.nodes).toHaveLength(2);
    expect(useAppStore.getState().documentSaveState).toBe("dirty");

    await advance(600);
    expect(pendingSaves).toHaveLength(2);
    expect(pendingSaves[1].nodes).toHaveLength(1);

    await resolveSave(1);
    expect(useAppStore.getState().documentSaveState).toBe("saved");
    expect(diskGraph?.nodes.map((item) => item.id)).toEqual(["root"]);
    expect(flowNodes().map((item) => item.id)).toEqual(["root"]);
  });

  it("preserves undo/redo when an autosaved deletion is followed by close", async () => {
    await mountView(twoNodeGraph);
    expect(flowNodes().map((item) => item.id)).toEqual(["root", "child"]);

    removeNodeFromFlow("child");
    expect(flowNodes().map((item) => item.id)).toEqual(["root"]);

    await advance(1800);
    expect(pendingSaves).toHaveLength(1);
    expect(pendingSaves[0].nodes.map((item) => item.id)).toEqual(["root"]);

    undo();
    expect(flowNodes().map((item) => item.id)).toEqual(["root", "child"]);

    // Closing flushes the restored graph even though the older autosave is
    // still in flight. The write queue orders the restored graph last.
    await act(async () => {
      root.unmount();
    });
    expect(pendingSaves).toHaveLength(2);
    expect(pendingSaves[1].nodes.map((item) => item.id)).toEqual(["root", "child"]);

    await resolveSave(0);
    await resolveSave(1);
    expect(diskGraph?.nodes.map((item) => item.id)).toEqual(["root", "child"]);
  });

  it("does not lose redo after an in-flight save of the undone state", async () => {
    await mountView(oneNodeGraph);

    act(() => {
      useAppStore.getState().mindmapActions?.addNode();
    });
    act(() => {
      useAppStore.getState().mindmapActions?.addNode();
    });
    expect(flowNodes()).toHaveLength(3);

    act(() => {
      useAppStore.getState().mindmapActions?.save();
    });
    expect(pendingSaves).toHaveLength(1);
    expect(pendingSaves[0].nodes).toHaveLength(3);

    // Undo the second add, then redo before the save resolves: live graph is
    // once again what the in-flight save is writing.
    undo();
    expect(flowNodes()).toHaveLength(2);
    redo();
    expect(flowNodes()).toHaveLength(3);

    await resolveSave(0);
    await advance(600);
    expect(diskGraph?.nodes).toHaveLength(3);
    expect(flowNodes()).toHaveLength(3);
    expect(useAppStore.getState().documentSaveState).toBe("saved");
  });
});

function measureFlowNodes() {
  const onNodesChange = flowMock.props?.onNodesChange as
    | ((changes: unknown) => void)
    | undefined;
  if (!onNodesChange) throw new Error("Missing onNodesChange");
  const changes = {
    getByType: () => [],
    applyTo: (nodes: Array<Record<string, unknown>>) =>
      nodes.map((item) => ({ ...item, measured: { width: 120, height: 36 } })),
  };
  act(() => {
    onNodesChange(changes);
  });
}

describe("Mindmap viewport on document switch", () => {
  it("fits the new map into view instead of keeping the previous map's viewport", async () => {
    await mountView(oneNodeGraph);
    const fitView = vi.fn();
    act(() => {
      const onInit = flowMock.props?.onInit as ((instance: unknown) => void) | undefined;
      onInit?.({ fitView });
    });
    measureFlowNodes();
    fitView.mockClear();

    act(() => {
      useAppStore.setState({
        activeFilePath: "/vault/Mindmaps/N.json",
        activeMindmapContent: graph([node("fresh", 250, 150)]),
      });
    });
    expect(flowNodes().map((item) => item.id)).toEqual(["fresh"]);
    expect(fitView).not.toHaveBeenCalled();

    measureFlowNodes();
    expect(fitView).toHaveBeenCalledOnce();
    expect(fitView).toHaveBeenCalledWith({ padding: 0.2, duration: 0 });
  });
});
