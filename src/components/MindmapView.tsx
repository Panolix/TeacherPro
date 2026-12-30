import { useState, useCallback, useEffect, useLayoutEffect, useRef } from "react";
import {
  ReactFlow,
  Controls,
  Background,
  addEdge,
  Node,
  Edge,
  Connection,
  ConnectionLineType,
  ConnectionMode,
  ReactFlowInstance,
  NodeChangeset,
  EdgeChangeset,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { useAppStore } from "../store";
import { useShallow } from "zustand/react/shallow";
import { Plus, X } from "lucide-react";
import { Button } from "./ui/Button";
import { FilePreviewBody, PreviewDialog } from "./ui/PreviewDialog";
import { useTranslation } from "../i18n/useTranslation";
import { clampContextMenuPosition } from "../utils/contextMenu";
import { registerCloseFlusher } from "../utils/closeFlush";
import { MindmapContextMenu } from "./mindmap/MindmapContextMenu";
import { useMindmapExport } from "./mindmap/useMindmapExport";
import { useMindmapMaterialDrop } from "./mindmap/useMindmapMaterialDrop";
import { useMindmapMaterialPreview } from "./mindmap/useMindmapMaterialPreview";
import {
  applyMindmapEdgeArrows,
  applyMindmapEdgeColor,
  applyMindmapEdgeDash,
  applyNodeShapeStyle,
  buildNodeColorStyle,
  createMindmapClipboard,
  DEFAULT_EDGE_COLOR,
  DEFAULT_EDGE_STROKE_WIDTH,
  edgeTypeForPathStyle,
  findAvailablePosition,
  getEdgeColor,
  getEdgeColorTargetIds,
  getMaterialMetaFromNode,
  getNodeLabel,
  instantiateMindmapClipboard,
  isDuplicateMindmapConnection,
  MATERIAL_NODE_STYLE,
  mindmapNodeTypes,
  NODE_STYLE,
  normalizeHexColor,
  normalizeNodeShape,
  type ContextMenuState,
  type EdgeArrowMode,
  type EdgeColorScope,
  type EdgeDashStyleId,
  type EdgePathStyleId,
  type MaterialDropPayload,
  type MindmapClipboard,
  type NodeColorPreset,
  type NodeShapeId,
} from "./mindmap/mindmapUtils";

// Session-scoped node clipboard so copied nodes can be pasted into this
// mindmap or after switching to another mindmap.
let sharedMindmapClipboard: MindmapClipboard | null = null;
let sharedMindmapPasteCount = 0;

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
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [customNodeColor, setCustomNodeColor] = useState("#212121");
  const [customEdgeColor, setCustomEdgeColor] = useState(DEFAULT_EDGE_COLOR);
  const [edgeColorScope, setEdgeColorScope] = useState<EdgeColorScope>("line");
  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const mindmapSurfaceRef = useRef<HTMLDivElement | null>(null);
  const activeFilePathRef = useRef(activeFilePath);
  activeFilePathRef.current = activeFilePath;
  const draggingNodeRef = useRef(false);
  const {
    materialPreview,
    setMaterialPreviewState,
    openMaterialItem,
    revealMaterialItem,
    previewMaterialItem,
  } = useMindmapMaterialPreview(vaultPath);

  // Editing state for Tauri (since window.prompt is blocked)
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");

  // Graphs handed to in-flight saves. The store echoes each saved graph back
  // via activeMindmapContent; every pending echo is recognized so an older
  // save's echo can never roll back newer edits or a newer in-flight save.
  type PendingWrite = { snapshot: string; path: string; result: Promise<boolean> };
  type PendingMindmapEcho = {
    nodes: Node[];
    edges: Edge[];
    snapshot: string;
    token: PendingWrite;
  };
  const pendingEchoesRef = useRef<PendingMindmapEcho[]>([]);
  // Snapshots submitted to the store that have not settled yet. Used to
  // recognize that returning to the previous disk snapshot while a different
  // graph is in flight still needs a follow-up save.
  const inFlightSnapshotsRef = useRef<PendingWrite[]>([]);
  const mindmapGenerationRef = useRef(0);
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
  // Last graph snapshot observed by the mutation effect. Tracking this
  // separately from the persisted baseline lets undo/redo count as graph
  // mutations even when they return to the previously saved graph.
  const mindmapObservedSnapshotRef = useRef<string>("");
  // Mirrors the lesson editor's revision guard: graph edits that happen while
  // a save is in flight must keep the document dirty.
  const mindmapRevisionRef = useRef(0);
  // The vault path whose graph the component currently holds (bound at load,
  // like the lesson editor's autosavePathRef). Flushes must target this path —
  // reading the live store during a switch would write the outgoing graph
  // into the incoming document.
  const mindmapPathRef = useRef<string | null>(null);
  // A loaded/new mindmap should always start in view. React Flow's `fitView`
  // prop only runs at mount, so switching documents later would otherwise keep
  // the previous map's pan/zoom and leave the new nodes off-screen.
  const pendingFitViewRef = useRef(false);

  const hasConflictingInFlightSnapshot = useCallback(
    (snapshot: string) =>
      inFlightSnapshotsRef.current.some((entry) => entry.snapshot !== snapshot),
    [],
  );

  const removePendingEcho = useCallback(
    (token: PendingWrite) => {
      pendingEchoesRef.current = pendingEchoesRef.current.filter(
        (entry) => entry.token !== token,
      );
    },
    [],
  );

  const flushMindmapAutosave = useCallback((manual = false): Promise<boolean> => {
    if (mindmapSaveTimerRef.current !== null) {
      window.clearTimeout(mindmapSaveTimerRef.current);
      mindmapSaveTimerRef.current = null;
    }
    // The flush target is the path this component's graph belongs to (bound
    // at load, like the lesson editor's autosavePathRef) — NOT the store's
    // live activeFilePath, which may already point at a different document
    // when this flush runs on a switch/unmount/close.
    const path = mindmapPathRef.current;
    if (!path || (!manual && !mindmapDirtyRef.current && !inFlightSnapshotsRef.current.length)) {
      return Promise.resolve(true);
    }
    const nodesSnapshot = nodesRef.current;
    const edgesSnapshot = edgesRef.current;
    const snapshot = JSON.stringify({ nodes: nodesSnapshot, edges: edgesSnapshot });
    if (!manual && !inFlightSnapshotsRef.current.length && snapshot === mindmapSnapshotRef.current) {
      mindmapDirtyRef.current = false;
      setDocumentSaveState("saved");
      return Promise.resolve(true);
    }
    // Only the last queued write determines the final disk state (A → B → A).
    // Close/switch must observe its result, including a failed write.
    const pending = inFlightSnapshotsRef.current;
    const last = pending[pending.length - 1];
    if (last?.path === path && last.snapshot === snapshot) {
      return last.result;
    }
    // Pre-register the echo guard so the store's echo of THIS save is
    // recognized by the sync effect (mirrors handleSave below).
    const generation = mindmapGenerationRef.current;
    const revisionAtStart = mindmapRevisionRef.current;
    setDocumentSaveState("saving");
    const result: Promise<boolean> = saveMindmapAtPath(path, nodesSnapshot, edgesSnapshot, { silent: !manual }).then((ok) => {
      inFlightSnapshotsRef.current = inFlightSnapshotsRef.current.filter(
        (entry) => entry !== token,
      );
      if (generation !== mindmapGenerationRef.current) {
        if (!ok) removePendingEcho(token);
        return ok;
      }
      if (!ok) {
        removePendingEcho(token);
        mindmapDirtyRef.current = true;
        setDocumentSaveState("error");
        return false;
      }
      // The completed write is now the disk baseline, even if the user
      // edited (or undid) the live graph while it was in flight.
      mindmapSnapshotRef.current = snapshot;
      const liveSnapshot = JSON.stringify({
        nodes: nodesRef.current,
        edges: edgesRef.current,
      });
      if (
        mindmapRevisionRef.current !== revisionAtStart ||
        liveSnapshot !== snapshot || hasConflictingInFlightSnapshot(snapshot)
      ) {
        mindmapDirtyRef.current = true;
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
      mindmapDirtyRef.current = false;
      setDocumentSaveState("saved");
      return true;
    });
    const token: PendingWrite = { path, snapshot, result };
    inFlightSnapshotsRef.current.push(token);
    pendingEchoesRef.current.push({ nodes: nodesSnapshot, edges: edgesSnapshot, snapshot, token });
    return result;
  }, [
    saveMindmapAtPath,
    setDocumentSaveState,
    hasConflictingInFlightSnapshot,
    removePendingEcho,
  ]);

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
      mindmapGenerationRef.current += 1;
      inFlightSnapshotsRef.current = [];
      pendingEchoesRef.current = [];
      mindmapPathRef.current = activeFilePathRef.current;
      pendingFitViewRef.current = true;
      setNodes(activeMindmapContent.nodes || []);
      setEdges(activeMindmapContent.edges || []);
      // Seed the dirty-check baseline with the loaded content and reset the
      // undo history — a freshly opened mindmap has nothing to undo.
      const loadedSnapshot = JSON.stringify({
        nodes: activeMindmapContent.nodes || [],
        edges: activeMindmapContent.edges || [],
      });
      mindmapSnapshotRef.current = loadedSnapshot;
      mindmapObservedSnapshotRef.current = loadedSnapshot;
      mindmapDirtyRef.current = false;
      suppressAutosaveOnceRef.current = true;
      pastRef.current = [];
      futureRef.current = [];
    } else {
      mindmapGenerationRef.current += 1;
      inFlightSnapshotsRef.current = [];
      pendingEchoesRef.current = [];
      mindmapPathRef.current = null;
      pendingFitViewRef.current = false;
      setNodes([]);
      setEdges([]);
      mindmapSnapshotRef.current = "";
      mindmapObservedSnapshotRef.current = "";
      mindmapDirtyRef.current = false;
      suppressAutosaveOnceRef.current = true;
      mindmapRevisionRef.current = 0;
      setDocumentSaveState("saved");
      pastRef.current = [];
      futureRef.current = [];
    }
  }, [activeMindmapContent, setDocumentSaveState]);

  // Frame every newly loaded or freshly created mindmap once its nodes have
  // been measured. Waiting for dimensions avoids fitting against zero-size
  // nodes (which would centre nothing and leave the viewport stale).
  useEffect(() => {
    if (!pendingFitViewRef.current || !flowInstance || nodes.length === 0) {
      return;
    }
    const allMeasured = nodes.every(
      (node) => node.measured?.width !== undefined || node.width !== undefined,
    );
    if (!allMeasured) {
      return;
    }
    pendingFitViewRef.current = false;
    flowInstance.fitView({ padding: 0.2, duration: 0 });
  }, [flowInstance, nodes]);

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
      if (snapshot !== mindmapObservedSnapshotRef.current) {
        // Every actual graph mutation advances the revision, even when an undo
        // returns to the graph that was last written to disk.
        mindmapObservedSnapshotRef.current = snapshot;
        mindmapRevisionRef.current += 1;
      }
      if (
        snapshot === mindmapSnapshotRef.current &&
        !hasConflictingInFlightSnapshot(snapshot)
      ) {
        if (mindmapDirtyRef.current) {
          mindmapDirtyRef.current = false;
          setDocumentSaveState("saved");
        }
        return;
      }
    }
    mindmapDirtyRef.current = true;
    if (draggingNodeRef.current) {
      mindmapRevisionRef.current += 1;
    }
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
  }, [
    nodes,
    edges,
    activeFilePath,
    flushMindmapAutosave,
    hasConflictingInFlightSnapshot,
    setDocumentSaveState,
  ]);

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
    if (!contextMenu || contextMenu.target.kind !== "node") {
      return;
    }

    const { nodeId } = contextMenu.target;
    const node = nodes.find((item) => item.id === nodeId);
    if (!node || getMaterialMetaFromNode(node)) {
      return;
    }

    const nodeBackground = normalizeHexColor(node.style?.background, "#212121");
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
    (changes: NodeChangeset<Node>) => {
      if (changes.getByType("remove").length > 0) {
        pushHistory();
      }
      setNodes((nds) => changes.applyTo(nds));
    },
    [pushHistory],
  );
  const onEdgesChange = useCallback(
    (changes: EdgeChangeset<Edge>) => {
      if (changes.getByType("remove").length > 0) {
        pushHistory();
      }
      setEdges((eds) => changes.applyTo(eds));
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
    if (activeFilePath) void flushMindmapAutosave(true);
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

  const { handleMaterialDragOver, handleMaterialDrop } = useMindmapMaterialDrop({
    flowInstance,
    mindmapSurfaceRef,
    nodes,
    draggedMaterial,
    pendingMaterialDrop,
    setDraggedMaterial,
    setPendingMaterialDrop,
    addMaterialNodeAt,
    logDebug,
  });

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

  const clearUiOverlays = useCallback(() => {
    setContextMenu(null);
    setEditingNodeId(null);
  }, []);
  const clearMaterialPreview = useCallback(() => {
    setMaterialPreviewState(null);
  }, [setMaterialPreviewState]);

  const {
    isPdfBusy,
    pdfPreviewUrl,
    setPdfPreviewUrl,
    handleExportPDF,
    handlePreviewPDF,
    handlePrintPDF,
  } = useMindmapExport({
    vaultPath,
    activeFilePath,
    flowInstance,
    nodes,
    mindmapSurfaceRef,
    clearUiOverlays,
    clearMaterialPreview,
  });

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
            className="tp-accent-btn px-6 h-8 rounded-[var(--tp-radius-control)] shadow-sm text-[13px] font-semibold whitespace-nowrap flex items-center gap-2 mx-auto"
          >
            <Plus className="w-5 h-5" />
            {t("mindmap.createNewMindmap")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="tp-mindmap h-full w-full bg-[var(--tp-bg-app)] relative flex flex-col print:bg-white">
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
                className="text-[length:var(--tp-font-title)] font-semibold"
                style={{ color: "var(--tp-t-1)" }}
              >
                {t("mindmap.workspaceTitle")}
              </p>
              <p
                className="mt-1 text-[length:var(--tp-font-body-sm)]"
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
          <div className="bg-[var(--tp-bg-2)] border border-[var(--tp-b-2)] p-6 rounded-[var(--tp-radius-modal)] shadow-xl min-w-[300px]">
            <div className="flex justify-between items-center mb-4">
              <h3 className="text-white font-semibold">{t("mindmap.editNode")}</h3>
              <button
                type="button"
                onClick={() => setEditingNodeId(null)}
                aria-label={t("mindmap.cancel")}
                title={t("mindmap.cancel")}
                className="inline-flex h-7 w-7 items-center justify-center rounded-[var(--tp-radius-control)] text-[var(--tp-t-3)] hover:bg-[var(--tp-bg-4)] hover:text-[var(--tp-t-1)]"
              >
                <X className="h-[18px] w-[18px]" strokeWidth={2.15} />
              </button>
            </div>
            <input
              type="text"
              value={editValue}
              onChange={(e) => setEditValue(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && saveEdit()}
              className="w-full bg-[var(--tp-bg-app)] border border-[var(--tp-b-2)] rounded-md px-3 py-2 text-[var(--tp-t-1)] focus:outline-none focus:border-[var(--tp-accent)] mb-4"
              autoFocus
            />
            <div className="flex justify-end gap-2">
              <button onClick={() => setEditingNodeId(null)} className="px-4 py-2 text-[13px] font-medium whitespace-nowrap text-gray-400 hover:text-white">
                {t("mindmap.cancel")}
              </button>
              <button onClick={saveEdit} className="tp-accent-btn px-4 py-2 text-[13px] font-semibold whitespace-nowrap rounded-md">
                {t("mindmap.save")}
              </button>
            </div>
          </div>
        </div>
      )}

      {contextMenu && (
        <MindmapContextMenu
          contextMenu={contextMenu}
          contextMenuRef={contextMenuRef}
          contextNode={contextNode}
          contextMaterialMeta={contextMaterialMeta}
          contextEdge={contextEdge}
          contextEdgeColor={contextEdgeColor}
          contextEdgeSourceOutgoingCount={contextEdgeSourceOutgoingCount}
          hasClipboard={Boolean(sharedMindmapClipboard)}
          customNodeColor={customNodeColor}
          setCustomNodeColor={setCustomNodeColor}
          customEdgeColor={customEdgeColor}
          setCustomEdgeColor={setCustomEdgeColor}
          edgeColorScope={edgeColorScope}
          setEdgeColorScope={setEdgeColorScope}
          onAdd={handleAddFromContextMenu}
          onCopy={handleCopyFromContextMenu}
          onCut={handleCutFromContextMenu}
          onPaste={handlePasteFromContextMenu}
          onSelectAll={handleSelectAllFromContextMenu}
          onPreviewMaterial={() => {
            void handlePreviewMaterialFromContextMenu();
          }}
          onOpenMaterial={() => {
            void handleOpenMaterialFromContextMenu();
          }}
          onRevealMaterial={() => {
            void handleRevealMaterialFromContextMenu();
          }}
          onRename={handleRenameFromContextMenu}
          onApplyNodeShape={handleApplyNodeShape}
          onApplyNodeColor={handleApplyNodeColor}
          onApplyCustomNodeColor={handleApplyCustomNodeColor}
          onDeleteNode={handleDeleteFromContextMenu}
          onApplyEdgePathStyle={handleApplyEdgePathStyle}
          onApplyEdgeDashStyle={handleApplyEdgeDashStyle}
          onApplyEdgeArrows={handleApplyEdgeArrows}
          onApplyEdgeColor={handleApplyEdgeColor}
          onApplyCustomEdgeColor={handleApplyCustomEdgeColor}
          onDeleteEdge={handleDeleteEdgeFromContextMenu}
        />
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
          forceColorMode="dark"
          className="print:!bg-white"
        >
          <Controls
            className="print:hidden"
            style={{
              display: "flex",
              flexDirection: "column",
              backgroundColor: "var(--tp-bg-2)",
              fill: "var(--tp-t-2)",
              border: "1px solid var(--tp-b-2)",
            }}
          />
          <Background className="print:hidden" color="var(--tp-b-2)" gap={16} />
        </ReactFlow>
      </div>
    </div>
  );
}
