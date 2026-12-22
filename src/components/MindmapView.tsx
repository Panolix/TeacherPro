import { useState, useCallback, useEffect, useLayoutEffect, useRef } from "react";
import {
  ReactFlow,
  Controls,
  Background,
  addEdge,
  applyNodeChanges,
  applyEdgeChanges,
  Node,
  Edge,
  Connection,
  ConnectionLineType,
  ConnectionMode,
  ReactFlowInstance,
  getNodesBounds,
  NodeChange,
  EdgeChange,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { useAppStore } from "../store";
import { useShallow } from "zustand/react/shallow";
import {
  Plus,
  X,
  FolderOpen,
  ExternalLink,
  Check,
  Copy as CopyIcon,
  Scissors,
  ClipboardPaste,
} from "lucide-react";
import { Button } from "./ui/Button";
import { FilePreviewBody, PreviewDialog } from "./ui/PreviewDialog";
import { useTranslation } from "../i18n/useTranslation";
import { invoke } from "@tauri-apps/api/core";
import { exists, readFile, readTextFile } from "@tauri-apps/plugin-fs";
import { createImageBlobUrl } from "../utils/filePreview";
import { resolveVaultMaterialPath } from "../utils/vaultMaterialPath";
import {
  createPdfBlobUrl,
  printCurrentWindow,
  printPdfBlobUrl,
  renderElementToPdfBytes,
  PdfExportError,
  describePdfRenderError,
  PRINT_PDF_PIXEL_RATIO,
  revokePdfBlobUrl,
  savePdfToVault,
} from "../utils/pdfExport";
import { buildContextMenuClassName, clampContextMenuPosition } from "../utils/contextMenu";
import { registerCloseFlusher } from "../utils/closeFlush";
import { type as osType } from "@tauri-apps/plugin-os";
import {
  applyMindmapEdgeArrows,
  applyMindmapEdgeColor,
  applyMindmapEdgeDash,
  applyNodeShapeStyle,
  buildNodeColorStyle,
  createMindmapClipboard,
  DEFAULT_EDGE_COLOR,
  DEFAULT_EDGE_STROKE_WIDTH,
  EDGE_COLOR_PRESETS,
  EDGE_DASH_PRESETS,
  EDGE_PATH_STYLE_PRESETS,
  edgeTypeForPathStyle,
  findAvailablePosition,
  getEdgeArrowMode,
  getEdgeColor,
  getEdgeColorTargetIds,
  getEdgeDashStyleId,
  getMaterialDropPayload,
  getMaterialMetaFromNode,
  getNodeLabel,
  getReadableTextColor,
  hasMaterialDropData,
  instantiateMindmapClipboard,
  isDuplicateMindmapConnection,
  MATERIAL_NODE_STYLE,
  mindmapNodeTypes,
  NODE_COLOR_PRESETS,
  NODE_SHAPE_PRESETS,
  NODE_STYLE,
  normalizeEdgePathStyleId,
  normalizeHexColor,
  normalizeNodeShape,
  type ContextMenuState,
  type EdgeArrowMode,
  type EdgeColorScope,
  type EdgeDashStyleId,
  type EdgePathStyleId,
  type MaterialDropPayload,
  type MaterialPreviewState,
  type MindmapClipboard,
  type NodeColorPreset,
  type NodeShapeId,
} from "./mindmap/mindmapUtils";

// Session-scoped node clipboard so copied nodes can be pasted into this
// mindmap or after switching to another mindmap.
let sharedMindmapClipboard: MindmapClipboard | null = null;
let sharedMindmapPasteCount = 0;

const EDGE_PATH_PREVIEW_PATHS: Record<EdgePathStyleId, string> = {
  smooth: "M4 18 H23 Q27 18 27 14 V8 Q27 4 31 4 H54",
  curved: "M4 18 C23 18 30 4 54 4",
  step: "M4 18 H29 V4 H54",
  straight: "M4 18 L54 4",
};

/** Miniature line previews used by the line context menu. */
function EdgePathGlyph({ id, color }: { id: EdgePathStyleId; color: string }) {
  return (
    <svg viewBox="0 0 58 22" className="h-[18px] w-full" fill="none" aria-hidden="true">
      <path
        d={EDGE_PATH_PREVIEW_PATHS[id]}
        stroke={color}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function EdgeDashGlyph({ id, color }: { id: EdgeDashStyleId; color: string }) {
  return (
    <svg viewBox="0 0 58 22" className="h-[18px] w-full" fill="none" aria-hidden="true">
      <path
        d="M4 17 C22 17 28 5 54 5"
        stroke={color}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeDasharray={id === "dashed" ? "7 5" : id === "dotted" ? "1.5 4" : undefined}
      />
    </svg>
  );
}

function EdgeArrowGlyph({ mode, color }: { mode: EdgeArrowMode; color: string }) {
  const hasStart = mode === "both";
  const hasEnd = mode === "end" || mode === "both";
  return (
    <svg viewBox="0 0 58 22" className="h-[18px] w-full" fill="none" aria-hidden="true">
      <line
        x1={hasStart ? 11 : 4}
        y1="11"
        x2={hasEnd ? 47 : 54}
        y2="11"
        stroke={color}
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      {hasEnd && <polygon points="55,11 45,6.5 47.6,11 45,15.5" fill={color} />}
      {hasStart && <polygon points="3,11 13,6.5 10.4,11 13,15.5" fill={color} />}
    </svg>
  );
}

export function MindmapView() {
  const {
    activeMindmapContent,
    saveMindmapAtPath,
    activeFilePath,
    createNewMindmap,
    vaultPath,
    draggedMaterial,
    setDraggedMaterial,
    pendingMaterialDrop,
    setPendingMaterialDrop,
    logDebug,
    setDocumentSaveState,
    setMindmapActions,
  } = useAppStore(
    useShallow((s) => ({
      activeMindmapContent: s.activeMindmapContent,
      saveMindmapAtPath: s.saveMindmapAtPath,
      activeFilePath: s.activeFilePath,
      createNewMindmap: s.createNewMindmap,
      vaultPath: s.vaultPath,
      draggedMaterial: s.draggedMaterial,
      setDraggedMaterial: s.setDraggedMaterial,
      pendingMaterialDrop: s.pendingMaterialDrop,
      setPendingMaterialDrop: s.setPendingMaterialDrop,
      logDebug: s.logDebug,
      setDocumentSaveState: s.setDocumentSaveState,
      setMindmapActions: s.setMindmapActions,
    })),
  );
  const { t } = useTranslation();
  const [nodes, setNodes] = useState<Node[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const [flowInstance, setFlowInstance] = useState<ReactFlowInstance<Node, Edge> | null>(null);
  const [isPdfBusy, setIsPdfBusy] = useState(false);
  const [pdfPreviewUrl, setPdfPreviewUrl] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [customNodeColor, setCustomNodeColor] = useState("#2d2d2d");
  const [customEdgeColor, setCustomEdgeColor] = useState(DEFAULT_EDGE_COLOR);
  const [edgeColorScope, setEdgeColorScope] = useState<EdgeColorScope>("line");
  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const [materialPreview, setMaterialPreview] = useState<MaterialPreviewState | null>(null);
  const mindmapSurfaceRef = useRef<HTMLDivElement | null>(null);
  const activeFilePathRef = useRef(activeFilePath);
  activeFilePathRef.current = activeFilePath;
  const draggingNodeRef = useRef(false);
  const previewRequestRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      previewRequestRef.current += 1;
    };
  }, []);

  const setMaterialPreviewState = useCallback((next: MaterialPreviewState | null) => {
    setMaterialPreview((previous) => {
      if (previous?.blobUrl) {
        URL.revokeObjectURL(previous.blobUrl);
      }
      return next;
    });
  }, []);

  // Editing state for Tauri (since window.prompt is blocked)
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");

  // Graphs handed to in-flight saves. The store echoes each saved graph back
  // via activeMindmapContent; every pending echo is recognized so an older
  // save's echo can never roll back newer edits or a newer in-flight save.
  const pendingEchoesRef = useRef<Array<{ nodes: Node[]; edges: Edge[] }>>([]);
  // Skip the one autosave-effect pass that runs in the same commit as a load.
  const suppressAutosaveOnceRef = useRef(false);

  // ── Autosave machinery (mirrors the lesson editor) ──
  // Mindmaps previously only saved via the explicit save button, so a crash
  // or hard window close discarded every unsaved node edit.
  const nodesRef = useRef<Node[]>([]);
  const edgesRef = useRef<Edge[]>([]);
  useEffect(() => {
    nodesRef.current = nodes;
    edgesRef.current = edges;
  });
  const mindmapSaveTimerRef = useRef<number | null>(null);
  const mindmapDirtyRef = useRef(false);
  // Serialized graph state that matches the last persisted version (updated
  // on load, on save, and on flush) — the dirty check compares against it.
  const mindmapSnapshotRef = useRef<string>("");
  // Mirrors the lesson editor's revision guard: graph edits that happen while
  // a save is in flight must keep the document dirty.
  const mindmapRevisionRef = useRef(0);
  // The vault path whose graph the component currently holds (bound at load,
  // like the lesson editor's autosavePathRef). Flushes must target this path —
  // reading the live store during a switch would write the outgoing graph
  // into the incoming document.
  const mindmapPathRef = useRef<string | null>(null);

  const flushMindmapAutosave = useCallback((): Promise<boolean> => {
    if (mindmapSaveTimerRef.current !== null) {
      window.clearTimeout(mindmapSaveTimerRef.current);
      mindmapSaveTimerRef.current = null;
    }
    // The flush target is the path this component's graph belongs to (bound
    // at load, like the lesson editor's autosavePathRef) — NOT the store's
    // live activeFilePath, which may already point at a different document
    // when this flush runs on a switch/unmount/close.
    const path = mindmapPathRef.current;
    if (!path || !mindmapDirtyRef.current) {
      return Promise.resolve(true);
    }
    const nodesSnapshot = nodesRef.current;
    const edgesSnapshot = edgesRef.current;
    const snapshot = JSON.stringify({ nodes: nodesSnapshot, edges: edgesSnapshot });
    if (snapshot === mindmapSnapshotRef.current) {
      mindmapDirtyRef.current = false;
      setDocumentSaveState("saved");
      return Promise.resolve(true);
    }
    // Pre-register the echo guard so the store's echo of THIS save is
    // recognized by the sync effect (mirrors handleSave below).
    pendingEchoesRef.current.push({ nodes: nodesSnapshot, edges: edgesSnapshot });
    const revisionAtStart = mindmapRevisionRef.current;
    setDocumentSaveState("saving");
    return saveMindmapAtPath(path, nodesSnapshot, edgesSnapshot, { silent: true }).then((ok) => {
      if (!ok) {
        setDocumentSaveState("error");
        return false;
      }
      if (mindmapRevisionRef.current !== revisionAtStart) {
        setDocumentSaveState("dirty");
        if (mindmapSaveTimerRef.current !== null) {
          window.clearTimeout(mindmapSaveTimerRef.current);
        }
        mindmapSaveTimerRef.current = window.setTimeout(() => {
          mindmapSaveTimerRef.current = null;
          void flushMindmapAutosave();
        }, 600);
        return false;
      }
      mindmapSnapshotRef.current = snapshot;
      mindmapDirtyRef.current = false;
      setDocumentSaveState("saved");
      return true;
    });
  }, [saveMindmapAtPath, setDocumentSaveState]);

  // Keep the flush target bound to the live active path (renames move it);
  // bound here — like the lesson editor's autosavePathRef — so flushes never
  // write the outgoing graph into a different document.
  useEffect(() => {
    if (mindmapPathRef.current !== activeFilePath) {
      mindmapPathRef.current = activeFilePath;
    }
  }, [activeFilePath]);

  // Register the flush for the window-close flow (App.tsx runs the registry
  // before confirming the close).
  useEffect(() => {
    return registerCloseFlusher(() => flushMindmapAutosave());
  }, [flushMindmapAutosave]);

  // Flush the outgoing mindmap when switching views, switching mindmaps, or
  // unmounting. Cleanups run before any new effects load the incoming graph,
  // so the refs still hold the outgoing document here.
  useEffect(() => {
    return () => {
      void flushMindmapAutosave();
    };
  }, [activeFilePath, flushMindmapAutosave]);

  // ── Undo/redo for graph mutations ──
  // Structural edits (add/delete/connect/color/rename, Delete-key removal)
  // snapshot the pre-mutation graph onto the past stack; undo moves the live
  // graph to the future stack and applies the past top (and vice versa), so
  // every step restores exactly one mutation. Position drags are intentionally
  // not snapshotted (noisy, non-destructive).
  const pastRef = useRef<{ nodes: Node[]; edges: Edge[] }[]>([]);
  const futureRef = useRef<{ nodes: Node[]; edges: Edge[] }[]>([]);
  const HISTORY_LIMIT = 50;

  const pushHistory = useCallback(() => {
    // Deleting a node fires remove changes for both nodes and edges in the
    // same synchronous pass — both handlers would push the identical
    // pre-mutation graph, making the first undo a no-op. Skip duplicates by
    // comparing against the last pushed snapshot.
    const last = pastRef.current[pastRef.current.length - 1];
    if (last && last.nodes === nodesRef.current && last.edges === edgesRef.current) {
      return;
    }
    pastRef.current.push({ nodes: nodesRef.current, edges: edgesRef.current });
    if (pastRef.current.length > HISTORY_LIMIT) {
      pastRef.current.shift();
    }
    // A new mutation invalidates everything that could have been redone.
    futureRef.current = [];
  }, []);

  const undo = useCallback(() => {
    const entry = pastRef.current.pop();
    if (!entry) {
      return;
    }
    futureRef.current.push({ nodes: nodesRef.current, edges: edgesRef.current });
    setNodes(entry.nodes);
    setEdges(entry.edges);
    // An undo changes the graph — it must persist like any other edit.
    mindmapDirtyRef.current = true;
  }, []);

  const redo = useCallback(() => {
    const entry = futureRef.current.pop();
    if (!entry) {
      return;
    }
    pastRef.current.push({ nodes: nodesRef.current, edges: edgesRef.current });
    setNodes(entry.nodes);
    setEdges(entry.edges);
    mindmapDirtyRef.current = true;
  }, []);

  const resolveNodeSelectionIds = useCallback((fallbackNodeId?: string | null): string[] => {
    const selectedIds = nodesRef.current
      .filter((node) => node.selected)
      .map((node) => node.id);
    if (fallbackNodeId) {
      return selectedIds.includes(fallbackNodeId) ? selectedIds : [fallbackNodeId];
    }
    return selectedIds;
  }, []);

  const copySelection = useCallback((fallbackNodeId?: string | null): boolean => {
    const nodeIds = resolveNodeSelectionIds(fallbackNodeId);
    const payload = createMindmapClipboard(nodesRef.current, edgesRef.current, { nodeIds });
    if (!payload) {
      return false;
    }
    sharedMindmapClipboard = payload;
    sharedMindmapPasteCount = 0;
    return true;
  }, [resolveNodeSelectionIds]);

  const cutSelection = useCallback((fallbackNodeId?: string | null): boolean => {
    const nodeIds = resolveNodeSelectionIds(fallbackNodeId);
    const payload = createMindmapClipboard(nodesRef.current, edgesRef.current, { nodeIds });
    if (!payload) {
      return false;
    }
    sharedMindmapClipboard = payload;
    sharedMindmapPasteCount = 0;
    const removedIds = new Set(nodeIds);
    pushHistory();
    setNodes((existing) => existing.filter((node) => !removedIds.has(node.id)));
    setEdges((existing) =>
      existing.filter(
        (edge) => !removedIds.has(edge.source) && !removedIds.has(edge.target),
      ),
    );
    return true;
  }, [pushHistory, resolveNodeSelectionIds]);

  const pasteSelection = useCallback((): boolean => {
    if (!sharedMindmapClipboard) {
      return false;
    }
    sharedMindmapPasteCount += 1;
    const pasted = instantiateMindmapClipboard(sharedMindmapClipboard, {
      offset: sharedMindmapPasteCount * 32,
      createId: () =>
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `node-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
    });
    if (pasted.nodes.length === 0) {
      return false;
    }
    pushHistory();
    setNodes((existing) => [
      ...existing.map((node) => (node.selected ? { ...node, selected: false } : node)),
      ...pasted.nodes,
    ]);
    setEdges((existing) => [
      ...existing.map((edge) => (edge.selected ? { ...edge, selected: false } : edge)),
      ...pasted.edges,
    ]);
    return true;
  }, [pushHistory]);

  const selectAllNodes = useCallback(() => {
    setNodes((existing) => {
      if (existing.length === 0 || existing.every((node) => node.selected)) {
        return existing;
      }
      return existing.map((node) => (node.selected ? node : { ...node, selected: true }));
    });
  }, []);

  // Ctrl/Cmd+Z/Y, A, C, X, V. Ignored while typing in inputs or the
  // node-rename field so text editing keeps its native shortcuts.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === "z") {
        event.preventDefault();
        if (event.shiftKey) {
          redo();
        } else {
          undo();
        }
      } else if (key === "y") {
        event.preventDefault();
        redo();
      } else if (key === "c" && !event.shiftKey) {
        if (copySelection()) {
          event.preventDefault();
        }
      } else if (key === "x" && !event.shiftKey) {
        if (cutSelection()) {
          event.preventDefault();
        }
      } else if (key === "v" && !event.shiftKey) {
        if (pasteSelection()) {
          event.preventDefault();
        }
      } else if (key === "a" && !event.shiftKey) {
        if (nodesRef.current.length > 0) {
          event.preventDefault();
          selectAllNodes();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo, copySelection, cutSelection, pasteSelection, selectAllNodes]);

  // Sync state when active file changes
  useEffect(() => {
    if (activeMindmapContent) {
      const echoedIndex = pendingEchoesRef.current.findIndex(
        (pending) =>
          activeMindmapContent.nodes === pending.nodes &&
          activeMindmapContent.edges === pending.edges,
      );
      if (echoedIndex >= 0) {
        // Echo of one of our own saves — discard that echo (and older ones)
        // and keep the live graph state.
        pendingEchoesRef.current.splice(0, echoedIndex + 1);
        return;
      }
      pendingEchoesRef.current = [];
      mindmapPathRef.current = activeFilePathRef.current;
      setNodes(activeMindmapContent.nodes || []);
      setEdges(activeMindmapContent.edges || []);
      // Seed the dirty-check baseline with the loaded content and reset the
      // undo history — a freshly opened mindmap has nothing to undo.
      mindmapSnapshotRef.current = JSON.stringify({
        nodes: activeMindmapContent.nodes || [],
        edges: activeMindmapContent.edges || [],
      });
      mindmapDirtyRef.current = false;
      suppressAutosaveOnceRef.current = true;
      pastRef.current = [];
      futureRef.current = [];
    } else {
      pendingEchoesRef.current = [];
      mindmapPathRef.current = null;
      setNodes([]);
      setEdges([]);
      mindmapSnapshotRef.current = "";
      mindmapDirtyRef.current = false;
      suppressAutosaveOnceRef.current = true;
      mindmapRevisionRef.current = 0;
      setDocumentSaveState("saved");
      pastRef.current = [];
      futureRef.current = [];
    }
  }, [activeMindmapContent, setDocumentSaveState]);

  // Debounced autosave: schedule 1.8s after the last graph mutation, mirroring
  // the lesson editor's cadence. Skips load/echo passes via the snapshot.
  // While a node drag is active, skip the per-frame JSON.stringify comparison
  // (pointer moves update nodes at 60fps); the debounce timer still re-arms and
  // the snapshot is checked when the flush runs after the drag settles.
  useEffect(() => {
    if (!activeFilePath) {
      return;
    }
    if (suppressAutosaveOnceRef.current) {
      suppressAutosaveOnceRef.current = false;
      return;
    }
    if (!draggingNodeRef.current) {
      const snapshot = JSON.stringify({ nodes, edges });
      if (snapshot === mindmapSnapshotRef.current) {
        if (mindmapDirtyRef.current) {
          mindmapDirtyRef.current = false;
          setDocumentSaveState("saved");
        }
        return;
      }
    }
    mindmapDirtyRef.current = true;
    mindmapRevisionRef.current += 1;
    setDocumentSaveState("dirty");
    if (mindmapSaveTimerRef.current !== null) {
      window.clearTimeout(mindmapSaveTimerRef.current);
    }
    mindmapSaveTimerRef.current = window.setTimeout(() => {
      mindmapSaveTimerRef.current = null;
      void flushMindmapAutosave();
    }, 1800);
    return () => {
      if (mindmapSaveTimerRef.current !== null) {
        window.clearTimeout(mindmapSaveTimerRef.current);
        mindmapSaveTimerRef.current = null;
      }
    };
  }, [nodes, edges, activeFilePath, flushMindmapAutosave, setDocumentSaveState]);

  useEffect(() => {
    const closeContextMenu = () => setContextMenu(null);
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setContextMenu(null);
        setEditingNodeId(null);
      }
    };

    window.addEventListener("click", closeContextMenu);
    window.addEventListener("keydown", onEscape);

    return () => {
      window.removeEventListener("click", closeContextMenu);
      window.removeEventListener("keydown", onEscape);
    };
  }, []);

  useEffect(() => {
    return () => {
      revokePdfBlobUrl(pdfPreviewUrl);
    };
  }, [pdfPreviewUrl]);

  useEffect(() => {
    return () => {
      if (materialPreview?.blobUrl) {
        URL.revokeObjectURL(materialPreview.blobUrl);
      }
    };
  }, [materialPreview]);

  useEffect(() => {
    if (!contextMenu || contextMenu.target.kind !== "node") {
      return;
    }

    const { nodeId } = contextMenu.target;
    const node = nodes.find((item) => item.id === nodeId);
    if (!node || getMaterialMetaFromNode(node)) {
      return;
    }

    const nodeBackground = normalizeHexColor(node.style?.background, "#2d2d2d");
    setCustomNodeColor(nodeBackground);
  }, [contextMenu, nodes]);

  useEffect(() => {
    if (!contextMenu || contextMenu.target.kind !== "edge") {
      return;
    }

    const { edgeId } = contextMenu.target;
    const edge = edges.find((item) => item.id === edgeId);
    if (!edge) {
      return;
    }

    setCustomEdgeColor(getEdgeColor(edge));
  }, [contextMenu, edges]);

  // Measure the rendered menu and pull it back inside the viewport if the
  // estimated clamp above was too optimistic (menus vary a lot in height).
  useLayoutEffect(() => {
    if (!contextMenu) {
      return;
    }
    const menu = contextMenuRef.current;
    if (!menu) {
      return;
    }
    const rect = menu.getBoundingClientRect();
    const padding = 8;
    const nextX = Math.max(
      padding,
      Math.min(contextMenu.x, window.innerWidth - rect.width - padding),
    );
    const nextY = Math.max(
      padding,
      Math.min(contextMenu.y, window.innerHeight - rect.height - padding),
    );
    if (Math.abs(nextX - contextMenu.x) > 0.5 || Math.abs(nextY - contextMenu.y) > 0.5) {
      setContextMenu((previous) =>
        previous ? { ...previous, x: nextX, y: nextY } : previous,
      );
    }
  }, [contextMenu]);

  const onNodesChange = useCallback(
    (changes: NodeChange<Node>[]) => {
      if (changes.some((change) => change.type === "remove")) {
        pushHistory();
      }
      setNodes((nds) => applyNodeChanges(changes, nds));
    },
    [pushHistory],
  );
  const onEdgesChange = useCallback(
    (changes: EdgeChange<Edge>[]) => {
      if (changes.some((change) => change.type === "remove")) {
        pushHistory();
      }
      setEdges((eds) => applyEdgeChanges(changes, eds));
    },
    [pushHistory],
  );
  const onConnect = useCallback((params: Connection) => {
    if (!params.source || !params.target) {
      return;
    }

    if (params.source === params.target) {
      return;
    }

    if (isDuplicateMindmapConnection(edges, params)) {
      return;
    }

    pushHistory();
    setEdges((existing) => {
      if (isDuplicateMindmapConnection(existing, params)) {
        return existing;
      }

      return addEdge(
        {
          ...params,
          type: "smoothstep",
          style: { stroke: DEFAULT_EDGE_COLOR, strokeWidth: DEFAULT_EDGE_STROKE_WIDTH },
        },
        existing,
      );
    });
  }, [edges, pushHistory]);

  const onReconnect = useCallback(
    (oldEdge: Edge, connection: Connection) => {
      const { source, target } = connection;
      if (!source || !target || source === target) {
        return;
      }
      if (
        isDuplicateMindmapConnection(
          edges.filter((edge) => edge.id !== oldEdge.id),
          connection,
        )
      ) {
        return;
      }
      pushHistory();
      setEdges((existing) =>
        existing.map((edge) =>
          edge.id === oldEdge.id
            ? {
                ...edge,
                source,
                target,
                sourceHandle: connection.sourceHandle ?? null,
                targetHandle: connection.targetHandle ?? null,
              }
            : edge,
        ),
      );
    },
    [edges, pushHistory],
  );

  const handleSave = () => {
    if (!activeFilePath) {
      return;
    }
    if (mindmapSaveTimerRef.current !== null) {
      window.clearTimeout(mindmapSaveTimerRef.current);
      mindmapSaveTimerRef.current = null;
    }
    const snapshot = JSON.stringify({ nodes, edges });
    const revisionAtStart = mindmapRevisionRef.current;
    pendingEchoesRef.current.push({ nodes, edges });
    setDocumentSaveState("saving");
    void saveMindmapAtPath(activeFilePath, nodes, edges).then((ok) => {
      if (!ok) {
        setDocumentSaveState("error");
        return;
      }
      if (mindmapRevisionRef.current === revisionAtStart) {
        mindmapSnapshotRef.current = snapshot;
        mindmapDirtyRef.current = false;
        setDocumentSaveState("saved");
      } else {
        setDocumentSaveState("dirty");
      }
    });
  };

  const addNodeAt = useCallback((preferredPosition?: { x: number; y: number }) => {
    pushHistory();
    setNodes((existing) => {
      const position = findAvailablePosition(preferredPosition, existing);
      const newNode: Node = {
        id: `${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        data: { label: t("mindmap.newIdea") },
        position,
        style: { ...NODE_STYLE },
      };

      return existing.concat(newNode);
    });
  }, [pushHistory, t]);

  const handleAddNode = () => {
    addNodeAt();
  };

  const resolveMaterialAbsolutePath = useCallback(
    async (relativePath: string): Promise<string | null> => {
      if (!vaultPath) {
        return null;
      }

      return resolveVaultMaterialPath(vaultPath, relativePath);
    },
    [vaultPath],
  );

  const openMaterialItem = useCallback(
    async (relativePath: string) => {
      const absolutePath = await resolveMaterialAbsolutePath(relativePath);
      if (!absolutePath) {
        return;
      }

      const isPresent = await exists(absolutePath);
      if (!isPresent) {
        alert(t("mindmap.alerts.materialPathNotFound", { path: relativePath }));
        return;
      }

      await invoke("open_file_in_default_app", { path: absolutePath });
    },
    [resolveMaterialAbsolutePath, t],
  );

  const revealMaterialItem = useCallback(
    async (relativePath: string) => {
      const absolutePath = await resolveMaterialAbsolutePath(relativePath);
      if (!absolutePath) {
        return;
      }

      const isPresent = await exists(absolutePath);
      if (!isPresent) {
        alert(t("mindmap.alerts.materialPathNotFound", { path: relativePath }));
        return;
      }

      await invoke("reveal_item_in_file_manager", { path: absolutePath });
    },
    [resolveMaterialAbsolutePath, t],
  );

  const previewMaterialItem = useCallback(
    async (relativePath: string, itemType: "file" | "folder") => {
      const fileName = relativePath.split("/").pop() || relativePath;
      if (itemType === "folder") {
        setMaterialPreviewState({
          title: fileName,
          kind: "error",
          message: t("mindmap.alerts.folderPreviewNotAvailable"),
        });
        return;
      }

      const requestId = ++previewRequestRef.current;
      const isStale = () => requestId !== previewRequestRef.current || !mountedRef.current;
      const extension = (fileName.split(".").pop() || "").toLowerCase();
      try {
        const absolutePath = await resolveMaterialAbsolutePath(relativePath);
        if (isStale()) return;
        if (!absolutePath) {
          setMaterialPreviewState({
            title: fileName,
            kind: "error",
            message: vaultPath
              ? t("mindmap.alerts.materialPathNotFound", { path: relativePath })
              : t("mindmap.alerts.pleaseOpenVault"),
          });
          return;
        }

        const isPresent = await exists(absolutePath);
        if (isStale()) return;
        if (!isPresent) {
          setMaterialPreviewState({
            title: fileName,
            kind: "error",
            message: t("mindmap.alerts.materialPathNotFound", { path: relativePath }),
          });
          return;
        }

        if (extension === "pdf") {
          const bytes = await readFile(absolutePath);
          if (isStale()) return;
          const blobUrl = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
          if (isStale()) {
            URL.revokeObjectURL(blobUrl);
            return;
          }
          setMaterialPreviewState({
            title: fileName,
            kind: "pdf",
            src: blobUrl,
            blobUrl,
          });
          return;
        }

        if (["png", "jpg", "jpeg", "gif", "webp", "svg"].includes(extension)) {
          const blobUrl = await createImageBlobUrl(absolutePath);
          if (isStale()) {
            URL.revokeObjectURL(blobUrl);
            return;
          }
          setMaterialPreviewState({
            title: fileName,
            kind: "image",
            src: blobUrl,
            blobUrl,
          });
          return;
        }

        if (["txt", "md", "json", "csv", "log", "js", "jsx", "ts", "tsx", "html", "css"].includes(extension)) {
          const text = await readTextFile(absolutePath);
          if (isStale()) return;
          setMaterialPreviewState({
            title: fileName,
            kind: "text",
            text,
          });
          return;
        }

        setMaterialPreviewState({
          title: fileName,
          kind: "error",
          message: t("mindmap.alerts.previewNotAvailable"),
        });
      } catch (error) {
        if (isStale()) return;
        console.error("Failed to preview mindmap material", error);
        setMaterialPreviewState({
          title: fileName,
          kind: "error",
          message: t("editor.materialLink.couldNotLoadPreview"),
        });
      }
    },
    [resolveMaterialAbsolutePath, setMaterialPreviewState, t, vaultPath],
  );

  const addMaterialNodeAt = useCallback(
    (
      payload: MaterialDropPayload,
      preferredPosition?: { x: number; y: number },
      sourceNodeId?: string,
    ) => {
      if (payload.itemType === "folder") {
        return;
      }
      pushHistory();
      const fileName = payload.relativePath.split("/").pop() || payload.relativePath;
      const nodeId = `${Date.now()}-${Math.floor(Math.random() * 1000)}`;

      setNodes((existing) => {
        const position = findAvailablePosition(preferredPosition, existing);
        const nodeLabel = payload.itemType === "folder"
          ? t("mindmap.materialNode.folder", { name: fileName })
          : t("mindmap.materialNode.material", { name: fileName });
        const newNode: Node = {
          id: nodeId,
          data: {
            label: nodeLabel,
            materialPath: payload.relativePath,
            materialItemType: payload.itemType,
          },
          position,
          style: { ...MATERIAL_NODE_STYLE },
        };

        return existing.concat(newNode);
      });

      if (sourceNodeId) {
        setEdges((existing) =>
          addEdge(
            {
              id: `e-${sourceNodeId}-${nodeId}`,
              source: sourceNodeId,
              target: nodeId,
              type: "smoothstep",
              style: { stroke: DEFAULT_EDGE_COLOR, strokeWidth: DEFAULT_EDGE_STROKE_WIDTH },
            },
            existing,
          ),
        );
      }
    },
    [pushHistory, t],
  );

  const handleMaterialDragOver = useCallback(
    (event: React.DragEvent) => {
      if (draggedMaterial || hasMaterialDropData(event.dataTransfer)) {
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      }
    },
    [draggedMaterial],
  );

  const handleMaterialDrop = useCallback(
    (event: React.DragEvent) => {
      if (!flowInstance) {
        return;
      }

      const payload =
        getMaterialDropPayload(event.dataTransfer) ||
        (draggedMaterial
          ? {
              relativePath: draggedMaterial.relativePath,
              itemType: draggedMaterial.isDirectory ? "folder" : "file",
            }
          : null);
      if (!payload) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();

      const flowPosition = flowInstance.screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      });

      const targetElement = (event.target as HTMLElement | null)?.closest(".react-flow__node");
      const sourceNodeId = targetElement?.getAttribute("data-id") || undefined;

      const sourceNode = sourceNodeId ? nodes.find((node) => node.id === sourceNodeId) : undefined;
      const preferredPosition = sourceNode
        ? { x: sourceNode.position.x + 240, y: sourceNode.position.y }
        : flowPosition;

      addMaterialNodeAt(payload, preferredPosition, sourceNodeId);
      setDraggedMaterial(null);
      setPendingMaterialDrop(null);
      logDebug(
        "mindmap",
        sourceNodeId ? "material-drop-linked" : "material-drop-node",
        `${payload.relativePath} -> ${sourceNodeId || "new"}`,
      );
    },
    [
      addMaterialNodeAt,
      draggedMaterial,
      flowInstance,
      logDebug,
      nodes,
      setDraggedMaterial,
      setPendingMaterialDrop,
    ],
  );

  // Window-level fallback for drag/drop. WebView2 can swallow the drop before
  // it reaches React Flow's wrapper; the sidebar already records the dragged
  // material in the store, so pointer hit-testing is enough to finish the drop.
  useEffect(() => {
    const onWindowDragOver = (event: DragEvent) => {
      if (!useAppStore.getState().draggedMaterial) {
        return;
      }
      const surface = mindmapSurfaceRef.current;
      if (!surface) {
        return;
      }
      const rect = surface.getBoundingClientRect();
      const inside =
        event.clientX >= rect.left &&
        event.clientX <= rect.right &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom;
      if (inside) {
        event.preventDefault();
        if (event.dataTransfer) {
          event.dataTransfer.dropEffect = "copy";
        }
      }
    };

    const onWindowDrop = (event: DragEvent) => {
      const active = useAppStore.getState().draggedMaterial;
      if (!active || !flowInstance) {
        return;
      }
      const surface = mindmapSurfaceRef.current;
      if (!surface) {
        return;
      }
      const rect = surface.getBoundingClientRect();
      const inside =
        event.clientX >= rect.left &&
        event.clientX <= rect.right &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom;
      if (!inside) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();

      const flowPosition = flowInstance.screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      });
      const targetElement = (document.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null)
        ?.closest(".react-flow__node") as HTMLElement | null;
      const sourceNodeId = targetElement?.getAttribute("data-id") || undefined;
      const sourceNode = sourceNodeId
        ? nodes.find((node) => node.id === sourceNodeId)
        : undefined;
      const preferredPosition = sourceNode
        ? { x: sourceNode.position.x + 240, y: sourceNode.position.y }
        : flowPosition;

      addMaterialNodeAt(
        {
          relativePath: active.relativePath,
          itemType: active.isDirectory ? "folder" : "file",
        },
        preferredPosition,
        sourceNodeId,
      );
      setDraggedMaterial(null);
      setPendingMaterialDrop(null);
      logDebug(
        "mindmap",
        sourceNodeId ? "material-drop-window-linked" : "material-drop-window",
        active.relativePath,
      );
    };

    window.addEventListener("dragover", onWindowDragOver, true);
    window.addEventListener("drop", onWindowDrop, true);
    return () => {
      window.removeEventListener("dragover", onWindowDragOver, true);
      window.removeEventListener("drop", onWindowDrop, true);
    };
  }, [
    addMaterialNodeAt,
    flowInstance,
    logDebug,
    nodes,
    setDraggedMaterial,
    setPendingMaterialDrop,
  ]);

  useEffect(() => {
    if (!flowInstance || !pendingMaterialDrop) {
      return;
    }

    const { clientX, clientY, relativePath, isDirectory } = pendingMaterialDrop;
    const shouldInsertAtCursor = clientX < 0 || clientY < 0;

    const surface = mindmapSurfaceRef.current;
    if (shouldInsertAtCursor) {
      const payload = {
        relativePath,
        itemType: isDirectory ? ("folder" as const) : ("file" as const),
      };
      const rect = surface?.getBoundingClientRect();
      const center = rect
        ? flowInstance.screenToFlowPosition({
            x: rect.left + rect.width / 2,
            y: rect.top + rect.height / 2,
          })
        : undefined;
      addMaterialNodeAt(payload, center);
      logDebug("mindmap", "double-click-insert-success", relativePath);
      setDraggedMaterial(null);
      setPendingMaterialDrop(null);
      return;
    }

    if (!surface) {
      setPendingMaterialDrop(null);
      return;
    }

    const rect = surface.getBoundingClientRect();
    const isInsideSurface =
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom;

    if (!isInsideSurface) {
      logDebug("mindmap", "drag-end-fallback-outside", `${relativePath} | x=${clientX},y=${clientY}`);
      setPendingMaterialDrop(null);
      return;
    }

    const flowPosition = flowInstance.screenToFlowPosition({
      x: clientX,
      y: clientY,
    });

    addMaterialNodeAt(
      {
        relativePath,
        itemType: isDirectory ? "folder" : "file",
      },
      flowPosition,
    );

    logDebug("mindmap", "drag-end-fallback-success", `${relativePath} | x=${clientX},y=${clientY}`);
    setDraggedMaterial(null);
    setPendingMaterialDrop(null);
  }, [
    addMaterialNodeAt,
    flowInstance,
    logDebug,
    pendingMaterialDrop,
    setDraggedMaterial,
    setPendingMaterialDrop,
  ]);

  const onNodeDoubleClick = useCallback(
    (_event: React.MouseEvent, node: Node) => {
      const materialMeta = getMaterialMetaFromNode(node);
      if (materialMeta) {
        void previewMaterialItem(materialMeta.relativePath, materialMeta.itemType);
        return;
      }

      setEditingNodeId(node.id);
      setEditValue(getNodeLabel(node, t("mindmap.newIdea")));
    },
    [previewMaterialItem, t],
  );

  const saveEdit = () => {
    if (editingNodeId && editValue.trim() !== "") {
      pushHistory();
      setNodes((nds) =>
        nds.map((n) => {
          if (n.id === editingNodeId) {
            return { ...n, data: { ...n.data, label: editValue } };
          }
          return n;
        }),
      );
    }
    setEditingNodeId(null);
  };

  const handlePaneContextMenu = useCallback(
    (event: MouseEvent | React.MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();

      if (!flowInstance) {
        return;
      }

      const flowPosition = flowInstance.screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      });

      const { x, y } = clampContextMenuPosition(event.clientX + 6, event.clientY + 6, {
        estimatedWidth: 220,
        estimatedHeight: 60,
      });

      setContextMenu({
        x,
        y,
        target: { kind: "pane", position: flowPosition },
      });
    },
    [flowInstance],
  );

  const handleNodeContextMenu = useCallback((event: React.MouseEvent, node: Node) => {
    event.preventDefault();
    event.stopPropagation();

    const isMaterialNode = Boolean(getMaterialMetaFromNode(node));
    const estimatedHeight = isMaterialNode ? 230 : 500;
    const { x, y } = clampContextMenuPosition(event.clientX + 6, event.clientY + 6, {
      estimatedWidth: 280,
      estimatedHeight,
    });

    setContextMenu({
      x,
      y,
      target: { kind: "node", nodeId: node.id, position: node.position },
    });
  }, []);

  const handleEdgeContextMenu = useCallback((event: React.MouseEvent, edge: Edge) => {
    event.preventDefault();
    event.stopPropagation();

    const { x, y } = clampContextMenuPosition(event.clientX + 6, event.clientY + 6, {
      estimatedWidth: 280,
      estimatedHeight: 420,
    });

    setEdgeColorScope("line");
    setContextMenu({ x, y, target: { kind: "edge", edgeId: edge.id } });
  }, []);

  const handleAddFromContextMenu = () => {
    if (!contextMenu) {
      return;
    }

    const target = contextMenu.target;

    if (target.kind === "pane") {
      addNodeAt(target.position);
      setContextMenu(null);
      return;
    }

    if (target.kind !== "node") {
      return;
    }

    const sourceNode = nodes.find((node) => node.id === target.nodeId);
    const preferred = sourceNode
      ? { x: sourceNode.position.x + 220, y: sourceNode.position.y }
      : target.position;
    const position = findAvailablePosition(preferred, nodes);
    const newNode: Node = {
      id: `${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      data: { label: t("mindmap.newIdea") },
      position,
      style: { ...NODE_STYLE },
    };

    pushHistory();
    setNodes((existing) => existing.concat(newNode));
    setEdges((existing) =>
      addEdge(
        {
          id: `e-${target.nodeId}-${newNode.id}`,
          source: target.nodeId,
          target: newNode.id,
          type: "smoothstep",
          style: { stroke: DEFAULT_EDGE_COLOR, strokeWidth: DEFAULT_EDGE_STROKE_WIDTH },
        },
        existing,
      ),
    );
    setContextMenu(null);
  };

  const handleRenameFromContextMenu = () => {
    if (!contextMenu || contextMenu.target.kind !== "node") {
      return;
    }

    const target = contextMenu.target;

    const node = nodes.find((n) => n.id === target.nodeId);
    if (!node) {
      return;
    }

    const materialMeta = getMaterialMetaFromNode(node);
    if (materialMeta) {
      setContextMenu(null);
      void previewMaterialItem(materialMeta.relativePath, materialMeta.itemType);
      return;
    }

    setEditingNodeId(node.id);
    setEditValue(getNodeLabel(node, t("mindmap.newIdea")));
    setContextMenu(null);
  };

  const handleDeleteFromContextMenu = () => {
    if (!contextMenu || contextMenu.target.kind !== "node") {
      return;
    }

    const { nodeId } = contextMenu.target;
    pushHistory();
    setNodes((existing) => existing.filter((node) => node.id !== nodeId));
    setEdges((existing) =>
      existing.filter((edge) => edge.source !== nodeId && edge.target !== nodeId),
    );
    setContextMenu(null);
  };

  const handleCopyFromContextMenu = () => {
    const fallbackNodeId =
      contextMenu && contextMenu.target.kind === "node" ? contextMenu.target.nodeId : null;
    copySelection(fallbackNodeId);
    setContextMenu(null);
  };

  const handleCutFromContextMenu = () => {
    const fallbackNodeId =
      contextMenu && contextMenu.target.kind === "node" ? contextMenu.target.nodeId : null;
    cutSelection(fallbackNodeId);
    setContextMenu(null);
  };

  const handlePasteFromContextMenu = () => {
    pasteSelection();
    setContextMenu(null);
  };

  const handleSelectAllFromContextMenu = () => {
    selectAllNodes();
    setContextMenu(null);
  };

  const handleApplyNodeColor = (preset: NodeColorPreset) => {
    if (!contextMenu || contextMenu.target.kind !== "node") {
      return;
    }

    const { nodeId } = contextMenu.target;
    pushHistory();
    setNodes((existing) =>
      existing.map((node) => {
        if (node.id !== nodeId) {
          return node;
        }

        if (getMaterialMetaFromNode(node)) {
          return node;
        }

        const shape = normalizeNodeShape(node.data?.shape);
        return {
          ...node,
          style: applyNodeShapeStyle(
            { ...(node.style || {}), ...preset.style },
            shape,
          ),
        };
      }),
    );
    setContextMenu(null);
  };

  const handleApplyCustomNodeColor = () => {
    handleApplyNodeColor({
      id: "custom",
      label: "Custom",
      style: buildNodeColorStyle(customNodeColor),
    });
  };

  const handleApplyNodeShape = (shape: NodeShapeId) => {
    if (!contextMenu || contextMenu.target.kind !== "node") {
      return;
    }

    const { nodeId } = contextMenu.target;
    pushHistory();
    setNodes((existing) =>
      existing.map((node) => {
        if (node.id !== nodeId || getMaterialMetaFromNode(node)) {
          return node;
        }

        return {
          ...node,
          data: { ...node.data, shape },
          style: applyNodeShapeStyle(node.style, shape),
        };
      }),
    );
    setContextMenu(null);
  };

  const handleApplyEdgeColor = (color: string) => {
    if (!contextMenu || contextMenu.target.kind !== "edge") {
      return;
    }

    const { edgeId } = contextMenu.target;
    pushHistory();
    setEdges((existing) => {
      const targetIds = new Set(getEdgeColorTargetIds(existing, edgeId, edgeColorScope));
      if (targetIds.size === 0) {
        return existing;
      }
      return existing.map((edge) =>
        targetIds.has(edge.id) ? applyMindmapEdgeColor(edge, color) : edge,
      );
    });
    setContextMenu(null);
  };

  const handleApplyCustomEdgeColor = () => {
    handleApplyEdgeColor(customEdgeColor);
  };

  const handleApplyEdgePathStyle = (id: EdgePathStyleId) => {
    if (!contextMenu || contextMenu.target.kind !== "edge") {
      return;
    }

    const { edgeId } = contextMenu.target;
    pushHistory();
    setEdges((existing) =>
      existing.map((edge) =>
        edge.id === edgeId ? { ...edge, type: edgeTypeForPathStyle(id) } : edge,
      ),
    );
    setContextMenu(null);
  };

  const handleApplyEdgeDashStyle = (dashId: EdgeDashStyleId) => {
    if (!contextMenu || contextMenu.target.kind !== "edge") {
      return;
    }

    const { edgeId } = contextMenu.target;
    pushHistory();
    setEdges((existing) =>
      existing.map((edge) =>
        edge.id === edgeId ? applyMindmapEdgeDash(edge, dashId) : edge,
      ),
    );
    setContextMenu(null);
  };

  const handleApplyEdgeArrows = (mode: EdgeArrowMode) => {
    if (!contextMenu || contextMenu.target.kind !== "edge") {
      return;
    }

    const { edgeId } = contextMenu.target;
    pushHistory();
    setEdges((existing) =>
      existing.map((edge) =>
        edge.id === edgeId ? applyMindmapEdgeArrows(edge, mode) : edge,
      ),
    );
    setContextMenu(null);
  };

  const handleDeleteEdgeFromContextMenu = () => {
    if (!contextMenu || contextMenu.target.kind !== "edge") {
      return;
    }

    const { edgeId } = contextMenu.target;
    pushHistory();
    setEdges((existing) => existing.filter((edge) => edge.id !== edgeId));
    setContextMenu(null);
  };

  let contextNode: Node | undefined;
  if (contextMenu && contextMenu.target.kind === "node") {
    const { nodeId } = contextMenu.target;
    contextNode = nodes.find((node) => node.id === nodeId);
  }
  const contextMaterialMeta = getMaterialMetaFromNode(contextNode);
  const contextEdgeId =
    contextMenu?.target.kind === "edge" ? contextMenu.target.edgeId : null;
  const contextEdge = contextEdgeId
    ? edges.find((edge) => edge.id === contextEdgeId)
    : undefined;
  const contextEdgeSourceOutgoingCount = contextEdge
    ? edges.filter((edge) => edge.source === contextEdge.source).length
    : 0;
  const contextEdgeColor = getEdgeColor(contextEdge);

  const handlePreviewMaterialFromContextMenu = async () => {
    if (!contextMaterialMeta) {
      return;
    }

    setContextMenu(null);
    await previewMaterialItem(contextMaterialMeta.relativePath, contextMaterialMeta.itemType);
  };

  const handleOpenMaterialFromContextMenu = async () => {
    if (!contextMaterialMeta) {
      return;
    }

    setContextMenu(null);
    try {
      await openMaterialItem(contextMaterialMeta.relativePath);
    } catch (error) {
      console.error("Failed to open mindmap material", error);
      alert(t("mindmap.alerts.couldNotOpen"));
    }
  };

  const handleRevealMaterialFromContextMenu = async () => {
    if (!contextMaterialMeta) {
      return;
    }

    setContextMenu(null);
    try {
      await revealMaterialItem(contextMaterialMeta.relativePath);
    } catch (error) {
      console.error("Failed to reveal mindmap material", error);
      alert(t("mindmap.alerts.couldNotReveal"));
    }
  };

  const createMindmapPdf = async (): Promise<{ pdfBytes: Uint8Array; fileName: string }> => {
    setContextMenu(null);
    setEditingNodeId(null);
    setMaterialPreviewState(null);

    const sourceElement = mindmapSurfaceRef.current || document.getElementById("mindmap-export-surface");
    if (!sourceElement) {
      throw new Error(t("mindmap.alerts.noCanvas"));
    }

    const exportHost = document.createElement("div");
    exportHost.style.position = "fixed";
    exportHost.style.left = "-100000px";
    exportHost.style.top = "0";
    exportHost.style.pointerEvents = "none";
    exportHost.style.opacity = "0";
    exportHost.style.zIndex = "-1";

    const clonedElement = sourceElement.cloneNode(true) as HTMLElement;
    clonedElement.classList.add("tp-mindmap-export-clone");

    let exportWidth = 1100;
    let exportHeight = 650;
    
    if (flowInstance && nodes.length > 0) {
      
      const bounds = getNodesBounds(flowInstance.getNodes());
      const minPadding = 100;
      
      exportWidth = Math.max(bounds.width + minPadding * 2, 1100);
      exportHeight = Math.max(bounds.height + minPadding * 2, 650);

      const paddingX = (exportWidth - bounds.width) / 2;
      const paddingY = (exportHeight - bounds.height) / 2;

      const viewportNode = clonedElement.querySelector(".react-flow__viewport") as HTMLElement;
      if (viewportNode) {
        viewportNode.style.transform = `translate(${-bounds.x + paddingX}px, ${-bounds.y + paddingY}px) scale(1)`;
      }
    } else {
      const sourceRect = sourceElement.getBoundingClientRect();
      exportWidth = Math.max(sourceRect.width, sourceElement.scrollWidth, 1100);
      exportHeight = Math.max(sourceRect.height, sourceElement.scrollHeight, 650);
    }

    clonedElement.style.width = `${exportWidth}px`;
    clonedElement.style.height = `${exportHeight}px`;

    clonedElement.querySelectorAll<HTMLElement>(".react-flow__controls, .react-flow__background, .react-flow__attribution, .react-flow__panel").forEach((node) => {
      node.style.display = "none";
    });

    exportHost.appendChild(clonedElement);
    document.body.appendChild(exportHost);

    try {
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      });

      const baseName = (activeFilePath?.split(/[\/\\]/).pop() || "mindmap")
        .replace(/\.json$/i, "")
        .replace(/[^a-zA-Z0-9\-_\s]/g, "")
        .replace(/\s+/g, "-");
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");

      const pdfBytes = await renderElementToPdfBytes(clonedElement, {
        orientation: "landscape",
        marginMm: 5,
        scale: PRINT_PDF_PIXEL_RATIO,
        backgroundColor: "#ffffff",
        multiPage: false,
        autoFormat: true,
      });
      return { pdfBytes, fileName: `${baseName}-${stamp}.pdf` };
    } finally {
      exportHost.remove();
    }
  };

  const handleExportPDF = async () => {
    if (!vaultPath) {
      alert(t("mindmap.alerts.pleaseOpenVault"));
      return;
    }

    setIsPdfBusy(true);

    try {
      const { pdfBytes, fileName } = await createMindmapPdf();

      const savedPath = await savePdfToVault({
        pdfBytes,
        fileName,
        vaultPath,
        dialogTitle: t("mindmap.alerts.exportDialogTitle"),
      });

      if (savedPath) {
        alert(t("mindmap.alerts.exportedSuccessfully"));
      }
    } catch (error) {
      console.error("Mindmap PDF export failed:", error);
      alert(t("mindmap.alerts.exportFailed", { error: error instanceof PdfExportError ? t(error.messageKey) : describePdfRenderError(error) }));
    } finally {
      setIsPdfBusy(false);
    }
  };

  const handlePreviewPDF = async () => {
    setIsPdfBusy(true);

    try {
      const { pdfBytes } = await createMindmapPdf();
      const nextUrl = createPdfBlobUrl(pdfBytes);
      setPdfPreviewUrl((previous) => {
        revokePdfBlobUrl(previous);
        return nextUrl;
      });
    } catch (error) {
      console.error("Mindmap PDF preview failed:", error);
      alert(t("mindmap.alerts.previewFailed", { error: describePdfRenderError(error) }));
    } finally {
      setIsPdfBusy(false);
    }
  };

  const handlePrintPDF = async () => {
    if (!vaultPath) {
      alert(t("mindmap.alerts.pleaseOpenVault"));
      return;
    }

    setIsPdfBusy(true);

    try {
      setContextMenu(null);
      setEditingNodeId(null);

      const { pdfBytes, fileName } = await createMindmapPdf();

      if (osType() === "windows") {
        // printPdfBlobUrl owns the blob URL lifecycle (it keeps it alive
        // while the print preview is open and revokes it on cleanup), so no
        // manual revoke here.
        try {
          await printPdfBlobUrl(createPdfBlobUrl(pdfBytes));
          return;
        } catch (printError) {
          console.warn(
            "Mindmap PDF blob print failed on Windows, falling back to webview print dialog.",
            printError,
          );
          await printCurrentWindow();
          return;
        }
      }
      
      const { tempDir, join } = await import("@tauri-apps/api/path");
      const { writeFile } = await import("@tauri-apps/plugin-fs");
      const { invoke } = await import("@tauri-apps/api/core");

      const sysTempDir = await tempDir();
      const tempPdfPath = await join(sysTempDir, fileName);

      await writeFile(tempPdfPath, pdfBytes);
      try {
        await invoke("print_pdf_file", { path: tempPdfPath });
      } finally {
        const { remove } = await import("@tauri-apps/plugin-fs");
        await remove(tempPdfPath).catch(() => {});
      }
    } catch (error) {
      console.error("Mindmap PDF print failed:", error);
      alert(t("mindmap.alerts.printFailed", { error: error instanceof PdfExportError ? t(error.messageKey) : describePdfRenderError(error) }));
    } finally {
      setIsPdfBusy(false);
    }
  };

  // Expose the canvas actions to the shared TopBar. The ref keeps the
  // registered callbacks current without re-registering on every render.
  const mindmapActionsRef = useRef({
    save: handleSave,
    preview: handlePreviewPDF,
    print: handlePrintPDF,
    export: handleExportPDF,
    addNode: handleAddNode,
  });
  mindmapActionsRef.current = {
    save: handleSave,
    preview: handlePreviewPDF,
    print: handlePrintPDF,
    export: handleExportPDF,
    addNode: handleAddNode,
  };

  useEffect(() => {
    if (!activeFilePath) {
      setMindmapActions(null);
      return;
    }
    setMindmapActions({
      save: () => mindmapActionsRef.current.save(),
      preview: () => mindmapActionsRef.current.preview(),
      print: () => mindmapActionsRef.current.print(),
      export: () => mindmapActionsRef.current.export(),
      addNode: () => mindmapActionsRef.current.addNode(),
      isPdfBusy,
    });
    return () => setMindmapActions(null);
  }, [activeFilePath, isPdfBusy, setMindmapActions]);

  if (!activeFilePath) {
    return (
      <div className="tp-mindmap h-full flex items-center justify-center" style={{ background: "var(--tp-bg-app)" }}>
        <div className="text-center max-w-md p-8">
          <h2 className="text-3xl font-bold text-gray-100 mb-4">{t("mindmap.readyState")}</h2>
          <p className="text-gray-400 mb-8">
            {t("mindmap.selectMindmap")}
          </p>
          <button
            onClick={() => createNewMindmap()}
            className="tp-accent-btn text-white px-6 py-2.5 rounded-lg shadow-sm transition-colors font-medium flex items-center gap-2 mx-auto"
          >
            <Plus className="w-5 h-5" />
            {t("mindmap.createNewMindmap")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="tp-mindmap h-full w-full bg-[#121212] relative flex flex-col print:bg-white">
      {nodes.length === 0 && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center print:hidden">
          <div
            className="pointer-events-auto flex max-w-[320px] flex-col items-center gap-3 rounded-[var(--tp-radius-card)] border border-dashed p-6 text-center"
            style={{
              borderColor: "var(--tp-b-3)",
              background: "color-mix(in srgb, var(--tp-bg-1) 90%, transparent)",
            }}
          >
            <div>
              <p
                className="text-[var(--tp-font-title)] font-semibold"
                style={{ color: "var(--tp-t-1)" }}
              >
                {t("mindmap.workspaceTitle")}
              </p>
              <p
                className="mt-1 text-[var(--tp-font-body-sm)]"
                style={{ color: "var(--tp-t-3)" }}
              >
                {t("mindmap.workspaceHint")}
              </p>
            </div>
            <Button
              variant="primary"
              size="sm"
              leadingIcon={<Plus className="h-3.5 w-3.5" />}
              onClick={handleAddNode}
            >
              {t("mindmap.addNode")}
            </Button>
          </div>
        </div>
      )}

      {/* Custom Node Edit Modal */}
      {editingNodeId && (
        <div className="absolute inset-0 z-50 bg-black/50 flex items-center justify-center">
          <div className="bg-[#1e1e1e] border border-[#333] p-6 rounded-xl shadow-xl min-w-[300px]">
            <div className="flex justify-between items-center mb-4">
              <h3 className="text-white font-semibold">{t("mindmap.editNode")}</h3>
              <button onClick={() => setEditingNodeId(null)} className="text-gray-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <input
              type="text"
              value={editValue}
              onChange={(e) => setEditValue(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && saveEdit()}
              className="w-full bg-[#121212] border border-[#333] rounded-md px-3 py-2 text-white focus:outline-none focus:border-[var(--tp-accent)] mb-4"
              autoFocus
            />
            <div className="flex justify-end gap-2">
              <button onClick={() => setEditingNodeId(null)} className="px-4 py-2 text-sm text-gray-400 hover:text-white">
                {t("mindmap.cancel")}
              </button>
              <button onClick={saveEdit} className="tp-accent-btn px-4 py-2 text-sm text-white rounded-md">
                {t("mindmap.save")}
              </button>
            </div>
          </div>
        </div>
      )}

      {contextMenu && (
        <div
          ref={contextMenuRef}
          className={buildContextMenuClassName("z-50 min-w-[180px]")}
          style={{
            top: contextMenu.y,
            left: contextMenu.x,
            ...(contextMenu.target.kind === "pane" ? {} : { width: 272 }),
          }}
          onClick={(event) => event.stopPropagation()}
        >
          {contextMenu.target.kind !== "edge" && (
            <button
              onClick={handleAddFromContextMenu}
              className="w-full text-left px-3 py-2 text-sm text-gray-200 hover:bg-[var(--tp-bg-4)] rounded"
            >
              {contextMenu.target.kind === "pane" ? t("mindmap.contextMenu.addNodeHere") : t("mindmap.contextMenu.addLinkedNode")}
            </button>
          )}

          {contextMenu.target.kind === "node" && (
            <>
              <button
                onClick={handleCopyFromContextMenu}
                className="w-full text-left px-3 py-2 text-sm text-gray-200 hover:bg-[var(--tp-bg-4)] rounded flex items-center gap-2"
              >
                <CopyIcon className="w-3.5 h-3.5" /> {t("mindmap.contextMenu.copy")}
              </button>
              <button
                onClick={handleCutFromContextMenu}
                className="w-full text-left px-3 py-2 text-sm text-gray-200 hover:bg-[var(--tp-bg-4)] rounded flex items-center gap-2"
              >
                <Scissors className="w-3.5 h-3.5" /> {t("mindmap.contextMenu.cut")}
              </button>
            </>
          )}

          {contextMenu.target.kind !== "edge" && sharedMindmapClipboard && (
            <button
              onClick={handlePasteFromContextMenu}
              className="w-full text-left px-3 py-2 text-sm text-gray-200 hover:bg-[var(--tp-bg-4)] rounded flex items-center gap-2"
            >
              <ClipboardPaste className="w-3.5 h-3.5" /> {t("mindmap.contextMenu.paste")}
            </button>
          )}

          {contextMenu.target.kind === "pane" && (
            <button
              onClick={handleSelectAllFromContextMenu}
              className="w-full text-left px-3 py-2 text-sm text-gray-200 hover:bg-[var(--tp-bg-4)] rounded"
            >
              {t("mindmap.contextMenu.selectAll")}
            </button>
          )}

          {contextMenu.target.kind === "node" && (
            <>
              {contextMaterialMeta ? (
                <>
                  <button
                    onClick={() => {
                      void handlePreviewMaterialFromContextMenu();
                    }}
                    className="w-full text-left px-3 py-2 text-sm text-gray-200 hover:bg-[var(--tp-bg-4)] rounded"
                  >
                    {t("mindmap.contextMenu.previewMaterial")}
                  </button>
                  <button
                    onClick={() => {
                      void handleOpenMaterialFromContextMenu();
                    }}
                    className="w-full text-left px-3 py-2 text-sm text-gray-200 hover:bg-[var(--tp-bg-4)] rounded flex items-center gap-2"
                  >
                    <ExternalLink className="w-3.5 h-3.5" /> {t("mindmap.contextMenu.open")}
                  </button>
                  <button
                    onClick={() => {
                      void handleRevealMaterialFromContextMenu();
                    }}
                    className="w-full text-left px-3 py-2 text-sm text-gray-200 hover:bg-[var(--tp-bg-4)] rounded flex items-center gap-2"
                  >
                    <FolderOpen className="w-3.5 h-3.5" /> {t("mindmap.contextMenu.revealInFileManager")}
                  </button>
                </>
              ) : (
                <>
                  <button
                    onClick={handleRenameFromContextMenu}
                    className="w-full text-left px-3 py-2 text-sm text-gray-200 hover:bg-[var(--tp-bg-4)] rounded"
                  >
                    {t("mindmap.contextMenu.renameNode")}
                  </button>

                  <div className="px-2 py-1.5">
                    <div className="text-[11px] uppercase tracking-wider text-gray-500 mb-2">{t("mindmap.contextMenu.nodeShape")}</div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {NODE_SHAPE_PRESETS.map((preset) => {
                        const isActive = normalizeNodeShape(contextNode?.data?.shape) === preset.id;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            title={t("mindmap.contextMenu.nodeShapes." + preset.id)}
                            aria-label={t("mindmap.contextMenu.nodeShapes." + preset.id)}
                            aria-pressed={isActive}
                            onClick={() => handleApplyNodeShape(preset.id)}
                            className={`tp-cm-shape-btn${isActive ? " is-active" : ""}`}
                          >
                            <span
                              className="block border border-current"
                              style={{
                                borderRadius:
                                  preset.id === "rounded"
                                    ? "4px"
                                    : preset.id === "pill"
                                      ? "999px"
                                      : preset.id === "square"
                                        ? "0px"
                                        : "50%",
                                width: preset.id === "oval" ? "20px" : "28px",
                                height: preset.id === "oval" ? "14px" : "16px",
                              }}
                            />
                            {t("mindmap.contextMenu.nodeShapes." + preset.id)}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="px-2 py-2">
                    <div className="text-[11px] uppercase tracking-wider text-gray-500 mb-2">{t("mindmap.contextMenu.nodeColor")}</div>
                    <div className="grid grid-cols-6 gap-2 justify-items-center">
                      {NODE_COLOR_PRESETS.map((preset) => {
                        const isActive =
                          String(contextNode?.style?.background ?? "").toLowerCase() ===
                          preset.style.background.toLowerCase();
                        const label = t("mindmap.nodeColors." + preset.id);
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            title={label}
                            aria-label={label}
                            aria-pressed={isActive}
                            onClick={() => handleApplyNodeColor(preset)}
                            className={`tp-cm-swatch${isActive ? " is-active" : ""}`}
                            style={{ backgroundColor: preset.style.background }}
                          >
                            {isActive && (
                              <Check
                                className="pointer-events-none h-3 w-3"
                                strokeWidth={3}
                                style={{
                                  color: getReadableTextColor(preset.style.background),
                                  filter: "drop-shadow(0 1px 1px rgba(0,0,0,0.45))",
                                }}
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>

                    <div className="mt-3 flex items-center gap-2">
                      <input
                        type="color"
                        value={customNodeColor}
                        onChange={(event) => setCustomNodeColor(event.target.value)}
                        className="h-7 w-10 rounded border border-[#444] bg-transparent cursor-pointer"
                        title={t("mindmap.contextMenu.customNodeColor")}
                      />
                      <button
                        type="button"
                        onClick={handleApplyCustomNodeColor}
                        className="tp-cm-btn tp-cm-btn--auto"
                      >
                        {t("mindmap.contextMenu.applyCustom")}
                      </button>
                    </div>
                  </div>
                </>
              )}

              <button
                onClick={handleDeleteFromContextMenu}
                className="w-full text-left px-3 py-2 text-sm text-red-300 hover:bg-[var(--tp-bg-4)] rounded"
              >
                {t("mindmap.contextMenu.deleteNode")}
              </button>
            </>
          )}

          {contextMenu.target.kind === "edge" && (
            <>
              <div className="px-2 py-1.5">
                <div className="text-[11px] uppercase tracking-wider text-gray-500 mb-1.5">
                  {t("mindmap.contextMenu.lineStyle")}
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {EDGE_PATH_STYLE_PRESETS.map((preset) => {
                    const isActive = normalizeEdgePathStyleId(contextEdge?.type) === preset.id;
                    const label = t("mindmap.contextMenu.linePaths." + preset.id);
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        title={label}
                        aria-label={label}
                        aria-pressed={isActive}
                        onClick={() => handleApplyEdgePathStyle(preset.id)}
                        className={`tp-cm-icon-btn${isActive ? " is-active" : ""}`}
                      >
                        <EdgePathGlyph id={preset.id} color={contextEdgeColor} />
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="px-2 py-1.5">
                <div className="text-[11px] uppercase tracking-wider text-gray-500 mb-1.5">
                  {t("mindmap.contextMenu.lineDash")}
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {EDGE_DASH_PRESETS.map((preset) => {
                    const isActive = getEdgeDashStyleId(contextEdge) === preset.id;
                    const label = t("mindmap.contextMenu.lineDashes." + preset.id);
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        title={label}
                        aria-label={label}
                        aria-pressed={isActive}
                        onClick={() => handleApplyEdgeDashStyle(preset.id)}
                        className={`tp-cm-icon-btn${isActive ? " is-active" : ""}`}
                      >
                        <EdgeDashGlyph id={preset.id} color={contextEdgeColor} />
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="px-2 py-1.5">
                <div className="text-[11px] uppercase tracking-wider text-gray-500 mb-1.5">
                  {t("mindmap.contextMenu.lineArrows")}
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {(["none", "end", "both"] as EdgeArrowMode[]).map((mode) => {
                    const isActive = getEdgeArrowMode(contextEdge) === mode;
                    const label = t("mindmap.contextMenu.lineArrowModes." + mode);
                    return (
                      <button
                        key={mode}
                        type="button"
                        title={label}
                        aria-label={label}
                        aria-pressed={isActive}
                        onClick={() => handleApplyEdgeArrows(mode)}
                        className={`tp-cm-icon-btn${isActive ? " is-active" : ""}`}
                      >
                        <EdgeArrowGlyph mode={mode} color={contextEdgeColor} />
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="px-2 py-2">
                <div className="text-[11px] uppercase tracking-wider text-gray-500 mb-2">
                  {t("mindmap.contextMenu.lineColor")}
                </div>
                <div className="grid grid-cols-6 gap-2 justify-items-center">
                  {EDGE_COLOR_PRESETS.map((preset) => {
                    const isActive = contextEdgeColor === preset.color.toLowerCase();
                    const label = t("mindmap.nodeColors." + preset.id);
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        title={label}
                        aria-label={label}
                        aria-pressed={isActive}
                        onClick={() => handleApplyEdgeColor(preset.color)}
                        className={`tp-cm-swatch${isActive ? " is-active" : ""}`}
                        style={{ backgroundColor: preset.color }}
                      >
                        {isActive && (
                          <Check
                            className="pointer-events-none h-3 w-3"
                            strokeWidth={3}
                            style={{
                              color: getReadableTextColor(preset.color),
                              filter: "drop-shadow(0 1px 1px rgba(0,0,0,0.45))",
                            }}
                          />
                        )}
                      </button>
                    );
                  })}
                </div>

                {contextEdgeSourceOutgoingCount > 1 && (
                  <div className="mt-3">
                    <div className="text-[11px] uppercase tracking-wider text-gray-500 mb-1.5">
                      {t("mindmap.contextMenu.applyColorTo")}
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEdgeColorScope("line")}
                        aria-pressed={edgeColorScope === "line"}
                        className={`tp-cm-btn${edgeColorScope === "line" ? " is-active" : ""}`}
                      >
                        {t("mindmap.contextMenu.thisLine")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEdgeColorScope("fromNode")}
                        aria-pressed={edgeColorScope === "fromNode"}
                        className={`tp-cm-btn${edgeColorScope === "fromNode" ? " is-active" : ""}`}
                      >
                        {t("mindmap.contextMenu.allFromNode")}
                      </button>
                    </div>
                  </div>
                )}

                <div className="mt-3 flex items-center gap-2">
                  <input
                    type="color"
                    value={customEdgeColor}
                    onChange={(event) => setCustomEdgeColor(event.target.value)}
                    className="h-7 w-10 rounded border border-[#444] bg-transparent cursor-pointer"
                    title={t("mindmap.contextMenu.customEdgeColor")}
                  />
                  <button
                    type="button"
                    onClick={handleApplyCustomEdgeColor}
                    className="tp-cm-btn tp-cm-btn--auto"
                  >
                    {t("mindmap.contextMenu.applyCustom")}
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={handleDeleteEdgeFromContextMenu}
                className="w-full text-left px-3 py-2 text-sm text-red-300 hover:bg-[var(--tp-bg-4)] rounded"
              >
                {t("mindmap.contextMenu.deleteEdge")}
              </button>
            </>
          )}
        </div>
      )}
      <PreviewDialog
        open={Boolean(materialPreview)}
        onClose={() => setMaterialPreviewState(null)}
        title={materialPreview?.title ?? ""}
        closeLabel={t("materialPreview.close")}
        size="5xl"
        reclaimIframeFocus={materialPreview?.kind === "pdf"}
      >
        {materialPreview && (
          <FilePreviewBody
            title={materialPreview.title}
            kind={materialPreview.kind === "error" ? null : materialPreview.kind}
            src={materialPreview.src}
            text={materialPreview.text}
            error={materialPreview.kind === "error" ? materialPreview.message : null}
            emptyFileLabel={t("mindmap.emptyFile")}
          />
        )}
      </PreviewDialog>

      <PreviewDialog
        open={Boolean(pdfPreviewUrl)}
        onClose={() => setPdfPreviewUrl(null)}
        title={t("editor.pdf.mindmapPreview")}
        closeLabel={t("materialPreview.close")}
        size="6xl"
        overlayClassName="p-6 print:hidden pdf-preview-modal"
        bodyClassName="overflow-hidden p-0"
        reclaimIframeFocus
        headerActions={
          <Button type="button" size="sm" variant="secondary" onClick={handlePrintPDF}>
            {t("editor.pdf.printSavePDF")}
          </Button>
        }
      >
        {pdfPreviewUrl && (
          <iframe
            src={pdfPreviewUrl}
            title={t("editor.pdf.mindmapPreview")}
            className="h-full w-full bg-white"
          />
        )}
      </PreviewDialog>

      <div
        id="mindmap-export-surface"
        ref={mindmapSurfaceRef}
        className="flex-1"
        onDragOver={handleMaterialDragOver}
        onDrop={handleMaterialDrop}
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={mindmapNodeTypes}
          onInit={setFlowInstance}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          connectionMode={ConnectionMode.Loose}
          deleteKeyCode={["Backspace", "Delete"]}
          onNodeDragStart={() => {
            draggingNodeRef.current = true;
          }}
          onNodeDragStop={() => {
            draggingNodeRef.current = false;
          }}
          onNodeDoubleClick={onNodeDoubleClick}
          onPaneContextMenu={handlePaneContextMenu}
          onNodeContextMenu={handleNodeContextMenu}
          onEdgeContextMenu={handleEdgeContextMenu}
          onReconnect={onReconnect}
          edgesReconnectable
          reconnectRadius={16}
          connectionLineType={ConnectionLineType.SmoothStep}
          connectionLineStyle={{
            stroke: DEFAULT_EDGE_COLOR,
            strokeWidth: DEFAULT_EDGE_STROKE_WIDTH,
          }}
          onPaneClick={() => setContextMenu(null)}
          panOnDrag={[0, 1]}
          fitView
          colorMode="dark"
          className="print:!bg-white"
        >
          <Controls
            className="print:hidden"
            style={{
              display: "flex",
              flexDirection: "column",
              backgroundColor: "#222",
              fill: "#ccc",
              border: "1px solid #333",
            }}
          />
          <Background className="print:hidden" color="#333" gap={16} />
        </ReactFlow>
      </div>
    </div>
  );
}
