import { useCallback, useEffect, type DragEvent as ReactDragEvent, type RefObject } from "react";
import type { Node, ReactFlowInstance, Edge } from "@xyflow/react";
import { useAppStore, type DraggedMaterialRef, type PendingMaterialDropRef } from "../../store";
import {
  getMaterialDropPayload,
  hasMaterialDropData,
  type MaterialDropPayload,
} from "./mindmapUtils";

interface UseMindmapMaterialDropParams {
  flowInstance: ReactFlowInstance<Node, Edge> | null;
  mindmapSurfaceRef: RefObject<HTMLDivElement | null>;
  nodes: Node[];
  draggedMaterial: DraggedMaterialRef | null;
  pendingMaterialDrop: PendingMaterialDropRef | null;
  setDraggedMaterial: (item: DraggedMaterialRef | null) => void;
  setPendingMaterialDrop: (drop: PendingMaterialDropRef | null) => void;
  addMaterialNodeAt: (
    payload: MaterialDropPayload,
    preferredPosition?: { x: number; y: number },
    sourceNodeId?: string,
  ) => void;
  logDebug: (source: string, action: string, detail?: string) => void;
}

export function useMindmapMaterialDrop({
  flowInstance,
  mindmapSurfaceRef,
  nodes,
  draggedMaterial,
  pendingMaterialDrop,
  setDraggedMaterial,
  setPendingMaterialDrop,
  addMaterialNodeAt,
  logDebug,
}: UseMindmapMaterialDropParams) {
  const handleMaterialDragOver = useCallback(
    (event: ReactDragEvent) => {
      if (draggedMaterial || hasMaterialDropData(event.dataTransfer)) {
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      }
    },
    [draggedMaterial],
  );

  const handleMaterialDrop = useCallback(
    (event: ReactDragEvent) => {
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
      const targetElement = (
        document.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null
      )?.closest(".react-flow__node") as HTMLElement | null;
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
    mindmapSurfaceRef,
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
      logDebug(
        "mindmap",
        "drag-end-fallback-outside",
        `${relativePath} | x=${clientX},y=${clientY}`,
      );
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

    logDebug(
      "mindmap",
      "drag-end-fallback-success",
      `${relativePath} | x=${clientX},y=${clientY}`,
    );
    setDraggedMaterial(null);
    setPendingMaterialDrop(null);
  }, [
    addMaterialNodeAt,
    flowInstance,
    logDebug,
    mindmapSurfaceRef,
    pendingMaterialDrop,
    setDraggedMaterial,
    setPendingMaterialDrop,
  ]);

  return { handleMaterialDragOver, handleMaterialDrop };
}
